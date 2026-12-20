#include "deploy_config.h"
#include "mqtt_link.h"
#include "zone_sensors.h"

#include <Adafruit_NeoPixel.h>
#include <ArduinoJson.h>
#include <WiFi.h>
#include <algorithm>
#include <driver/rtc_io.h>
#include <ld2410.h>

namespace {
#define TABLE_TOPIC "lib/" LIB_ZONE "/" LIB_TABLE "/"
constexpr char CONFIG_TOPIC[] = "lib/dev/" LIB_SEAT_DEVICE "/config";
constexpr char S01_CMD[] = TABLE_TOPIC "S01/cmd";
constexpr char S02_CMD[] = TABLE_TOPIC "S02/cmd";
constexpr const char *SUBSCRIPTIONS[] = {S01_CMD, S02_CMD, CONFIG_TOPIC};
constexpr MqttLink::Node NODE = {LIB_SEAT_DEVICE, config::SEAT_MQTT_USER, config::SEAT_MQTT_PASS,
                                 "lib/dev/" LIB_SEAT_DEVICE "/status", SUBSCRIPTIONS, 3};
constexpr uint32_t SAMPLE_INTERVAL_MS = 200;
constexpr uint32_t STABLE_MS = 10000;
constexpr uint32_t BLINK_MS = 500;
constexpr uint32_t RADAR_TIMEOUT_MS = 750;
constexpr uint32_t DIAGNOSTIC_INTERVAL_MS = 1000;

enum class Presence { Unknown, Absent, AbsentItem, Present };
enum class Led { Local, Green, Yellow, Red, OrangeBlink, Purple, Off };

struct RadarReading {
  bool radar = false;
  uint16_t distance = 0;
  uint16_t movingDistance = 0;
  uint16_t stillDistance = 0;
  uint8_t movingEnergy = 0;
  uint8_t stillEnergy = 0;
};

struct Seat {
  Seat(const char *stateTopic, const char *cmdTopic, uint8_t fsrPin, uint16_t threshold,
       uint8_t ledPin, HardwareSerial &port, int rx, int tx)
      : stateTopic(stateTopic), cmdTopic(cmdTopic), fsrPin(fsrPin), threshold(threshold),
        strip(8, ledPin, NEO_GRB + NEO_KHZ800), port(port), rx(rx), tx(tx) {}

  const char *stateTopic;
  const char *cmdTopic;
  uint8_t fsrPin;
  uint16_t threshold;
  Adafruit_NeoPixel strip;
  HardwareSerial &port;
  int rx;
  int tx;
  ld2410 radar;
  uint16_t samples[5] = {};
  uint8_t sampleIndex = 0;
  uint8_t sampleCount = 0;
  uint16_t medianAdc = 0;
  uint16_t peakAdc = 0;
  bool hasRadarData = false;
  uint32_t lastRadarData = 0;
  bool radarInRange = false;
  RadarReading latestRadar;
  Presence stable = Presence::Unknown;
  Presence candidate = Presence::Unknown;
  uint32_t candidateSince = 0;
  bool changed = false;
  uint32_t lastReport = 0;
  Led requestedLed = Led::Local;
  uint32_t displayedColor = UINT32_MAX;
};

Seat seats[] = {
    {TABLE_TOPIC "S01/state", S01_CMD, 4, config::FSR_THRESHOLD_S01, 6, Serial2, 17, 18},
    {TABLE_TOPIC "S02/state", S02_CMD, 5, config::FSR_THRESHOLD_S02, 7, Serial1, 15, 16},
};
MqttLink mqtt;
uint32_t lastSample = 0;
uint32_t heartbeatMs = config::SENSOR_REPORT_INTERVAL_MS;
uint16_t radarMaxCm = config::RADAR_MAX_CM;
uint32_t lastDiagnostic = 0;
bool serialDiagnostics = false;

const char *stateName(Presence state) {
  switch (state) {
    case Presence::Present: return "PRESENT";
    case Presence::AbsentItem: return "ABSENT_ITEM";
    default: return "ABSENT";
  }
}

bool inRange(uint16_t distance, uint8_t energy, uint8_t threshold) {
  return distance > 0 && distance <= radarMaxCm && energy >= threshold;
}

bool radarReady(const Seat &seat, uint32_t now) {
  return seat.hasRadarData && now - seat.lastRadarData < RADAR_TIMEOUT_MS;
}

bool hasPressure(const Seat &seat) {
  const uint16_t threshold = seat.latestRadar.distance == config::NEARBY_DISTANCE_CM ? 0 : seat.threshold;
  return seat.medianAdc > threshold;
}

void sampleSeat(Seat &seat, uint32_t now) {
  seat.samples[seat.sampleIndex] = analogRead(seat.fsrPin);
  seat.sampleIndex = (seat.sampleIndex + 1) % 5;
  if (seat.sampleCount < 5) ++seat.sampleCount;

  if (seat.sampleCount == 5) {
    uint16_t ordered[5];
    std::copy_n(seat.samples, 5, ordered);
    std::sort(ordered, ordered + 5);
    seat.medianAdc = ordered[2];
    seat.peakAdc = std::max(seat.peakAdc, seat.medianAdc);
  }
  if (!radarReady(seat, now) || seat.sampleCount < 5) {
    seat.candidate = Presence::Unknown;
    seat.radarInRange = false;
    return;
  }

  RadarReading reading;
  // Khung LD2410C có thể chứa số khoảng cách dù radar chưa xác nhận mục tiêu đó.
  const uint16_t movingCm = seat.radar.movingTargetDetected() ? seat.radar.movingTargetDistance() : 0;
  const uint16_t stillCm = seat.radar.stationaryTargetDetected() ? seat.radar.stationaryTargetDistance() : 0;
  reading.movingDistance = movingCm;
  reading.stillDistance = stillCm;
  reading.movingEnergy = seat.radar.movingTargetEnergy();
  reading.stillEnergy = seat.radar.stationaryTargetEnergy();
  const uint8_t energyThreshold = seat.radarInRange ? config::RADAR_ENERGY_OFF : config::RADAR_ENERGY_ON;
  const bool moving = inRange(movingCm, reading.movingEnergy, energyThreshold);
  const bool still = inRange(stillCm, reading.stillEnergy, energyThreshold);
  reading.radar = moving || still;
  seat.radarInRange = reading.radar;
  if (moving && still) reading.distance = std::min(movingCm, stillCm);
  else if (moving) reading.distance = movingCm;
  else if (still) reading.distance = stillCm;

  seat.latestRadar = reading;
  Presence observed = Presence::Absent;
  if (hasPressure(seat)) observed = reading.radar ? Presence::Present : Presence::AbsentItem;

  if (observed != seat.candidate) {
    seat.candidate = observed;
    seat.candidateSince = now;
  } else if (observed != seat.stable && now - seat.candidateSince >= STABLE_MS) {
    seat.stable = observed;
    seat.changed = true;
  }
}

void reportSeat(Seat &seat, uint32_t now) {
  if (seat.stable == Presence::Unknown) return;
  const bool heartbeat = mqtt.online() && !mqtt.hasPendingEvents() && radarReady(seat, now) &&
                         now - seat.lastReport >= heartbeatMs;
  if (!seat.changed && !heartbeat) return;

  const bool pressure = hasPressure(seat);
  const bool nearby = seat.stable == Presence::Absent && !pressure &&
                      seat.latestRadar.distance == config::NEARBY_DISTANCE_CM;
  JsonDocument report;
  report["ts"] = MqttLink::timestamp();
  report["state"] = nearby ? "NEARBY" : stateName(seat.stable);
  report["fsr"] = int(pressure);
  report["fsr_adc"] = seat.medianAdc;
  report["fsr_peak_adc"] = seat.peakAdc;
  report["radar"] = int(seat.latestRadar.radar);
  report["dist_cm"] = nullptr;
  report["move_cm"] = nullptr;
  report["still_cm"] = nullptr;
  if (seat.latestRadar.distance) report["dist_cm"] = seat.latestRadar.distance;
  if (seat.latestRadar.movingDistance) report["move_cm"] = seat.latestRadar.movingDistance;
  if (seat.latestRadar.stillDistance) report["still_cm"] = seat.latestRadar.stillDistance;
  report["move_e"] = seat.latestRadar.movingEnergy;
  report["still_e"] = seat.latestRadar.stillEnergy;
  report["rssi"] = WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0;

  char payload[192];
  serializeJson(report, payload, sizeof(payload));
  // Giữ bản tin chuyển trạng thái trong hàng đợi QoS 1, gửi mẫu định kỳ qua QoS 0.
  const bool sent = seat.changed ? mqtt.publishEvent(seat.stateTopic, payload)
                                 : mqtt.publishTelemetry(seat.stateTopic, payload);
  if (sent) {
    seat.changed = false;
    seat.lastReport = now;
    seat.peakAdc = 0;
    Serial.printf("[%s] %s\n", seat.stateTopic, payload);
  }
}

bool readLed(const char *name, Led &led) {
  if (!name) return false;
  if (!strcmp(name, "GREEN")) led = Led::Green;
  else if (!strcmp(name, "YELLOW")) led = Led::Yellow;
  else if (!strcmp(name, "RED")) led = Led::Red;
  else if (!strcmp(name, "ORANGE_BLINK")) led = Led::OrangeBlink;
  else if (!strcmp(name, "PURPLE")) led = Led::Purple;
  else if (!strcmp(name, "OFF")) led = Led::Off;
  else if (!strcmp(name, "AUTO")) led = Led::Local;
  else return false;
  return true;
}

void updateLed(Seat &seat, uint32_t now) {
  Led led = mqtt.online() ? seat.requestedLed : Led::Local;
  if (led == Led::Local && seat.stable != Presence::Unknown) {
    if (seat.stable == Presence::AbsentItem) led = Led::OrangeBlink;
    else led = seat.stable == Presence::Present ? Led::Red : Led::Green;
  }
  uint32_t color = 0;
  switch (led) {
    case Led::Green: color = Adafruit_NeoPixel::Color(0, 255, 0); break;
    case Led::Yellow: color = Adafruit_NeoPixel::Color(255, 180, 0); break;
    case Led::Red: color = Adafruit_NeoPixel::Color(255, 0, 0); break;
    case Led::Purple: color = Adafruit_NeoPixel::Color(140, 0, 255); break;
    case Led::OrangeBlink:
      if ((now / BLINK_MS) % 2 == 0) color = Adafruit_NeoPixel::Color(255, 55, 0);
      break;
    default: break;
  }
  if (color == seat.displayedColor) return;
  seat.strip.fill(color);
  seat.strip.show();
  seat.displayedColor = color;
}

void handleCommand(const MqttLink::Command &command) {
  JsonDocument json;
  if (deserializeJson(json, command.payload)) return;
  if (!strcmp(command.topic, CONFIG_TOPIC)) {
    // Ví dụ: {"fsr_s01":800,"fsr_s02":800,"radar_max_cm":75,"heartbeat_s":1,"serial_diagnostics":true}
    const int fsr1 = json["fsr_s01"] | -1;
    const int fsr2 = json["fsr_s02"] | -1;
    const int distance = json["radar_max_cm"] | -1;
    const int seconds = json["heartbeat_s"] | -1;
    if (fsr1 >= 0 && fsr1 <= 4095) seats[0].threshold = fsr1;
    if (fsr2 >= 0 && fsr2 <= 4095) seats[1].threshold = fsr2;
    if (distance >= 1 && distance <= 600) radarMaxCm = distance;
    if (seconds >= 1 && seconds <= 3600) heartbeatMs = seconds * 1000UL;
    if (json["serial_diagnostics"].is<bool>()) serialDiagnostics = json["serial_diagnostics"].as<bool>();
    return;
  }
  for (Seat &seat : seats) {
    if (!strcmp(command.topic, seat.cmdTopic)) readLed(json["led"].as<const char *>(), seat.requestedLed);
  }
}

void logDiagnostics(uint32_t now) {
  if (!serialDiagnostics || now - lastDiagnostic < DIAGNOSTIC_INTERVAL_MS) return;
  lastDiagnostic = now;
  for (Seat &seat : seats) {
    Serial.printf("[CAL %s] adc=%u threshold=%u radar=%d move=%d move_cm=%u move_e=%u "
                  "still=%d still_cm=%u still_e=%u detection_cm=%u\n",
                  seat.stateTopic, seat.medianAdc, seat.threshold, radarReady(seat, now),
                  seat.radar.movingTargetDetected(), seat.radar.movingTargetDistance(), seat.radar.movingTargetEnergy(),
                  seat.radar.stationaryTargetDetected(), seat.radar.stationaryTargetDistance(),
                  seat.radar.stationaryTargetEnergy(), seat.radar.detectionDistance());
  }
}

uint16_t adcProbeMedian(uint8_t pin) {
  uint16_t samples[21];
  delay(18);
  for (uint16_t &sample : samples) {
    sample = analogRead(pin);
    delay(2);
  }
  std::sort(samples, samples + 21);
  return samples[10];
}

uint8_t highSampleCount(uint8_t pin, uint8_t inputMode) {
  pinMode(pin, inputMode);
  delay(15);
  uint8_t high = 0;
  for (uint8_t i = 0; i < 11; ++i) {
    high += digitalRead(pin) == HIGH;
    delay(2);
  }
  return high;
}

void probeAdcPulls() {
  for (const Seat &seat : seats) {
    const auto pin = static_cast<gpio_num_t>(seat.fsrPin);
    // Ensure Arduino has initialized the ADC channel before changing RTC pulls.
    analogRead(seat.fsrPin);
    const esp_err_t initialUp = rtc_gpio_pullup_dis(pin);
    const esp_err_t initialDown = rtc_gpio_pulldown_dis(pin);
    const uint16_t baseline = adcProbeMedian(seat.fsrPin);

    const esp_err_t enableDown = rtc_gpio_pulldown_en(pin);
    const uint16_t pullDown = adcProbeMedian(seat.fsrPin);
    const esp_err_t disableDown = rtc_gpio_pulldown_dis(pin);

    const esp_err_t enableUp = rtc_gpio_pullup_en(pin);
    const uint16_t pullUp = adcProbeMedian(seat.fsrPin);
    const esp_err_t disableUp = rtc_gpio_pullup_dis(pin);
    const uint16_t restored = adcProbeMedian(seat.fsrPin);
    const bool ok = initialUp == ESP_OK && initialDown == ESP_OK && enableDown == ESP_OK &&
                    disableDown == ESP_OK && enableUp == ESP_OK && disableUp == ESP_OK;
    Serial.printf("[ADC-PROBE] GPIO%u baseline=%u down=%u up=%u restored=%u ok=%d\n", seat.fsrPin,
                  baseline, pullDown, pullUp, restored, ok);

    // Test the same pad in digital input mode, then restore the ADC channel.
    const uint8_t digitalDown = highSampleCount(seat.fsrPin, INPUT_PULLDOWN);
    const uint8_t digitalUp = highSampleCount(seat.fsrPin, INPUT_PULLUP);
    pinMode(seat.fsrPin, INPUT);
    analogSetPinAttenuation(seat.fsrPin, ADC_11db);
    const uint16_t restoredAdc = adcProbeMedian(seat.fsrPin);
    Serial.printf("[GPIO-PROBE] GPIO%u down_high=%u up_high=%u samples=11 restored_adc=%u\n", seat.fsrPin,
                  digitalDown, digitalUp, restoredAdc);
  }
}

void logRadarConfiguration() {
  for (Seat &seat : seats) {
    if (!seat.radar.requestCurrentConfiguration()) {
      Serial.printf("[RADAR-CONFIG %s] Khong doc duoc cau hinh\n", seat.stateTopic);
      continue;
    }
    Serial.printf("[RADAR-CONFIG %s] motion_max=%u still_max=%u idle_s=%u\n", seat.stateTopic,
                  seat.radar.max_moving_gate, seat.radar.max_stationary_gate, seat.radar.sensor_idle_time);
    for (uint8_t gate = 0; gate < 9; ++gate) {
      Serial.printf("[RADAR-CONFIG %s] gate=%u motion=%u still=%u\n", seat.stateTopic, gate,
                    seat.radar.motion_sensitivity[gate], seat.radar.stationary_sensitivity[gate]);
    }
  }
}

void handleSerialDiagnostic() {
  static char command[sizeof("radar-config")];
  static size_t length = 0;
  while (Serial.available()) {
    const int character = Serial.read();
    if (character == '\r') continue;
    if (character == '\n') {
      if (length < sizeof(command)) {
        command[length] = '\0';
        if (!strcmp(command, "adc-pulls")) probeAdcPulls();
        else if (!strcmp(command, "radar-config")) logRadarConfiguration();
      }
      length = 0;
    } else if (length < sizeof(command)) {
      command[length++] = character;
    }
  }
}
}  // namespace

void setup() {
  Serial.begin(115200);
  Serial.println("[Seat/Zone] " LIB_SEAT_DEVICE);
  analogReadResolution(12);
  for (Seat &seat : seats) {
    pinMode(seat.fsrPin, INPUT);
    analogSetPinAttenuation(seat.fsrPin, ADC_11db);
    seat.strip.begin();
    seat.strip.setBrightness(config::LED_BRIGHTNESS);
    seat.strip.clear();
    seat.strip.show();
    seat.port.setRxBufferSize(1024);
    seat.port.begin(256000, SERIAL_8N1, seat.rx, seat.tx);
    seat.radar.begin(seat.port, false);
  }
  beginZoneSensors();
  mqtt.begin(NODE);
}

void loop() {
  mqtt.service();
  handleSerialDiagnostic();
  const uint32_t now = millis();
  for (Seat &seat : seats) {
    seat.radar.read();
    if (seat.radar.isConnected() && seat.radar.getFrameData().length) {
      seat.hasRadarData = true;
      seat.lastRadarData = now;
    }
  }

  MqttLink::Command command;
  while (mqtt.read(command)) handleCommand(command);
  if (now - lastSample >= SAMPLE_INTERVAL_MS) {
    lastSample = now;
    for (Seat &seat : seats) {
      sampleSeat(seat, now);
      reportSeat(seat, now);
    }
  }
  logDiagnostics(now);
  for (Seat &seat : seats) updateLed(seat, now);
  serviceZoneSensors(mqtt);
  delay(1);
}
