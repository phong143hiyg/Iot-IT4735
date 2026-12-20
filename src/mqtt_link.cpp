#include "mqtt_link.h"

#include "deploy_config.h"

#include <WiFi.h>
#include <cstring>
#include <mqtt_config.h>
#include <time.h>

namespace {
constexpr char ONLINE[] = R"({"status":"online"})";
constexpr char OFFLINE[] = R"({"status":"offline"})";
constexpr uint32_t WIFI_RETRY_MS = 15000;
constexpr uint32_t ACK_RETRY_MS = OUTBOX_EXPIRED_TIMEOUT_MS + 2000;
}

void MqttLink::begin(const Node &node) {
  node_ = &node;
  if (config::WIFI_SSID[0] == '\0') {
    Serial.println("[WiFi] Dien WIFI_SSID va WIFI_PASS trong deploy_config.h");
    return;
  }

  commands_ = xQueueCreate(8, sizeof(Command));
  acknowledgements_ = xQueueCreate(8, sizeof(int));
  if (!commands_ || !acknowledgements_) {
    Serial.println("[MQTT] Khong tao duoc hang doi");
    return;
  }

  esp_mqtt_client_config_t mqtt = {};
  const bool tls = config::MQTT_CA_PEM[0] != '\0';
  mqtt.broker.address.hostname = config::MQTT_HOST;
  mqtt.broker.address.port = config::MQTT_PORT;
  mqtt.broker.address.transport = tls ? MQTT_TRANSPORT_OVER_SSL : MQTT_TRANSPORT_OVER_TCP;
  if (tls) mqtt.broker.verification.certificate = config::MQTT_CA_PEM;
  mqtt.credentials.client_id = node.id;
  mqtt.credentials.username = node.user;
  mqtt.credentials.authentication.password = node.password;
  mqtt.session.protocol_ver = MQTT_PROTOCOL_V_3_1_1;
  mqtt.session.keepalive = 20;
  mqtt.session.last_will.topic = node.statusTopic;
  mqtt.session.last_will.msg = OFFLINE;
  mqtt.session.last_will.qos = 1;
  mqtt.session.last_will.retain = true;
  mqtt.network.reconnect_timeout_ms = 3000;
  mqtt.network.timeout_ms = 3000;
  mqtt.outbox.limit = 4096;

  client_ = esp_mqtt_client_init(&mqtt);
  if (!client_) {
    Serial.println("[MQTT] Khong khoi tao duoc MQTT client");
    return;
  }
  esp_mqtt_client_register_event(client_, MQTT_EVENT_ANY, onEvent, this);

  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
    const uint8_t reason = info.wifi_sta_disconnected.reason;
    Serial.printf("[WiFi] Mat lien ket (reason=%u, %s)\n", reason,
                  WiFi.STA.disconnectReasonName(static_cast<wifi_err_reason_t>(reason)));
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
    Serial.printf("[WiFi] Da noi voi AP tren kenh %u, dang cho IP\n", info.wifi_sta_connected.channel);
  }, ARDUINO_EVENT_WIFI_STA_CONNECTED);
  WiFi.begin(config::WIFI_SSID, config::WIFI_PASS);
  lastWifiAttempt_ = millis();
}

int64_t MqttLink::timestamp() {
  const time_t now = time(nullptr);
  return now >= 1700000000 ? now : 0;
}

bool MqttLink::online() const {
  return brokerReady_.load() && WiFi.status() == WL_CONNECTED;
}

void MqttLink::service() {
  if (!client_) return;

  const uint32_t now = millis();
  const bool wifiConnected = WiFi.status() == WL_CONNECTED;
  if (wifiConnected && !wifiWasConnected_) {
    Serial.printf("[WiFi] IP %s\n", WiFi.localIP().toString().c_str());
    configTime(0, 0, "pool.ntp.org", "time.google.com");
  }
  wifiWasConnected_ = wifiConnected;
  if (!wifiConnected && now - lastWifiAttempt_ >= WIFI_RETRY_MS) {
    lastWifiAttempt_ = now;
    WiFi.reconnect();
  }
  if (wifiConnected && !clientStarted_ && (config::MQTT_CA_PEM[0] == '\0' || timestamp())) {
    clientStarted_ = esp_mqtt_client_start(client_) == ESP_OK;
  }

  int ack;
  while (xQueueReceive(acknowledgements_, &ack, 0) == pdTRUE) {
    if (inFlight_ != ack) continue;
    pendingHead_ = (pendingHead_ + 1) % EVENT_CAPACITY;
    --pendingCount_;
    inFlight_ = -1;
  }
  // Giữ bản sao cho tới PUBACK để gửi lại nếu outbox hết hạn trong lúc mất mạng.
  if (inFlight_ >= 0 && now - sentAt_ >= ACK_RETRY_MS) inFlight_ = -1;
  if (pendingCount_ && inFlight_ < 0 && online()) {
    const PendingEvent &event = pending_[pendingHead_];
    inFlight_ = esp_mqtt_client_enqueue(client_, event.topic, event.payload, 0, 1, false, true);
    sentAt_ = now;
  }
}

bool MqttLink::publishEvent(const char *topic, const char *payload) {
  if (pendingCount_ == EVENT_CAPACITY || strlen(payload) >= sizeof(PendingEvent::payload)) {
    Serial.printf("[MQTT] Khong luu duoc ban tin %s\n", topic);
    return false;
  }
  PendingEvent &event = pending_[(pendingHead_ + pendingCount_) % EVENT_CAPACITY];
  event.topic = topic;
  strcpy(event.payload, payload);
  ++pendingCount_;
  return true;
}

bool MqttLink::publishTelemetry(const char *topic, const char *payload) {
  return online() && esp_mqtt_client_publish(client_, topic, payload, 0, 0, false) >= 0;
}

bool MqttLink::read(Command &command) {
  return commands_ && xQueueReceive(commands_, &command, 0) == pdTRUE;
}

void MqttLink::onEvent(void *context, esp_event_base_t, int32_t id, void *data) {
  auto &link = *static_cast<MqttLink *>(context);
  const auto event = static_cast<esp_mqtt_event_handle_t>(data);
  switch (id) {
    case MQTT_EVENT_CONNECTED:
      for (size_t i = 0; i < link.node_->subscriptionCount; ++i) {
        esp_mqtt_client_subscribe(event->client, link.node_->subscriptions[i], 1);
      }
      esp_mqtt_client_enqueue(event->client, link.node_->statusTopic, ONLINE, 0, 1, true, true);
      link.brokerReady_ = true;
      Serial.printf("[MQTT] Online %s\n", link.node_->id);
      break;
    case MQTT_EVENT_DISCONNECTED:
      link.brokerReady_ = false;
      xQueueReset(link.commands_);
      Serial.println("[MQTT] Mat ket noi");
      break;
    case MQTT_EVENT_PUBLISHED:
      xQueueSend(link.acknowledgements_, &event->msg_id, 0);
      break;
    case MQTT_EVENT_DATA: {
      Command command = {};
      if (event->current_data_offset || event->data_len != event->total_data_len ||
          event->topic_len <= 0 || event->topic_len >= sizeof(command.topic) ||
          event->data_len <= 0 || event->data_len >= sizeof(command.payload)) break;
      memcpy(command.topic, event->topic, event->topic_len);
      memcpy(command.payload, event->data, event->data_len);
      command.retained = event->retain;
      xQueueSend(link.commands_, &command, 0);
      break;
    }
    case MQTT_EVENT_ERROR:
      if (event->error_handle) {
        Serial.printf("[MQTT] Loi type=%d return_code=%d errno=%d\n",
                      event->error_handle->error_type, event->error_handle->connect_return_code,
                      event->error_handle->esp_transport_sock_errno);
      }
      break;
    default:
      break;
  }
}
