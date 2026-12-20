#pragma once

#include <Arduino.h>
#include <atomic>
#include <mqtt_client.h>

class MqttLink {
public:
  struct Node {
    const char *id;
    const char *user;
    const char *password;
    const char *statusTopic;
    const char *const *subscriptions;
    size_t subscriptionCount;
  };

  struct Command {
    char topic[72];
    char payload[384];
    bool retained;
  };

  void begin(const Node &node);
  void service();
  bool online() const;
  bool hasPendingEvents() const { return pendingCount_ != 0; }
  bool read(Command &command);
  bool publishEvent(const char *topic, const char *payload);
  bool publishTelemetry(const char *topic, const char *payload);
  static int64_t timestamp();

private:
  static void onEvent(void *context, esp_event_base_t base, int32_t id, void *data);

  struct PendingEvent {
    const char *topic;  // Các topic có thời gian sống bằng firmware.
    char payload[192];
  };
  static constexpr size_t EVENT_CAPACITY = 128;
  PendingEvent pending_[EVENT_CAPACITY];
  size_t pendingHead_ = 0;
  size_t pendingCount_ = 0;
  int inFlight_ = -1;
  uint32_t sentAt_ = 0;

  const Node *node_ = nullptr;
  esp_mqtt_client_handle_t client_ = nullptr;
  QueueHandle_t commands_ = nullptr;
  QueueHandle_t acknowledgements_ = nullptr;
  std::atomic<bool> brokerReady_{false};
  bool clientStarted_ = false;
  bool wifiWasConnected_ = false;
  uint32_t lastWifiAttempt_ = 0;
};
