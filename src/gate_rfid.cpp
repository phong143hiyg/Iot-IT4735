#include "deploy_config.h"
#include "mqtt_link.h"

#include <Adafruit_SSD1306.h>
#include <ArduinoJson.h>
#include <MFRC522.h>
#include <SPI.h>
#include <Wire.h>

namespace {
constexpr char SWIPE_TOPIC[] = "lib/gate/" LIB_GATE "/swipe";
constexpr char RESPONSE_TOPIC[] = "lib/gate/" LIB_GATE "/resp";
constexpr const char *SUBSCRIPTIONS[] = {RESPONSE_TOPIC};
constexpr MqttLink::Node NODE = {LIB_GATE_DEVICE, config::GATE_MQTT_USER, config::GATE_MQTT_PASS,
                                 "lib/dev/" LIB_GATE_DEVICE "/status", SUBSCRIPTIONS, 1};

constexpr uint8_t BTN_DIR_PIN = 4;
constexpr uint8_t BUZZER_PIN = 5;
constexpr uint8_t LED_OK_PIN = 6;
constexpr uint8_t LED_ERR_PIN = 7;
constexpr uint8_t RC522_SS_PIN = 10;
constexpr uint8_t RC522_RST_PIN = 14;
constexpr uint32_t RESPONSE_TIMEOUT_MS = 1500;
constexpr uint32_t BUTTON_DEBOUNCE_MS = 35;
constexpr uint32_t FEEDBACK_MS = 1800;
constexpr uint32_t REPEAT_CARD_MS = 750;
constexpr uint32_t DISPLAY_RETRY_MS = 5000;

MFRC522 rfid(RC522_SS_PIN, RC522_RST_PIN);
Adafruit_SSD1306 display(128, 64, &Wire, -1, 100000, 50000);
MqttLink mqtt;

bool displayReady = false;
bool displayBusReady = false;
uint32_t lastDisplayAttempt = 0;
bool entering = true;
bool buttonRaw = HIGH;
bool buttonStable = HIGH;
uint32_t buttonChangedAt = 0;
bool wasOnline = false;
bool awaitingResponse = false;
uint32_t swipeAt = 0;
bool showingFeedback = false;
uint32_t feedbackAt = 0;
bool buzzing = false;
uint32_t buzzerAt = 0;
uint32_t buzzerMs = 0;
int freeSeats = -1;
char lastUid[21] = "";
uint32_t lastCardAt = 0;

void show(const char *message) {
  if (!displayReady) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.println(F("THU VIEN THONG MINH"));
  display.println(entering ? F("Chieu: VAO (IN)") : F("Chieu: RA (OUT)"));
  display.print(F("Cho trong: "));
  if (freeSeats >= 0) display.println(freeSeats);
  else display.println(F("--"));
  display.println();
  display.println(message);
  display.display();
}

void showIdle() {
  show(mqtt.online() ? "Moi quet the" : "Dang cho ket noi");
}

void initializeDisplay() {
  lastDisplayAttempt = millis();
  if (!displayBusReady) return;

  for (const uint8_t address : {0x3C, 0x3D}) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0 && display.begin(SSD1306_SWITCHCAPVCC, address, false, false)) {
      displayReady = true;
      Serial.printf("[Gate] OLED san sang tai 0x%02X\n", address);
      showIdle();
      return;
    }
  }
}

void setBuzzer(bool on) {
  digitalWrite(BUZZER_PIN, on != config::BUZZER_ACTIVE_LOW ? HIGH : LOW);
}

void beep(uint32_t duration) {
  buzzing = true;
  buzzerAt = millis();
  buzzerMs = duration;
  setBuzzer(true);
}

void showResult(bool granted, const char *message, bool sound = true) {
  awaitingResponse = false;
  showingFeedback = true;
  feedbackAt = millis();
  digitalWrite(LED_OK_PIN, granted ? HIGH : LOW);
  digitalWrite(LED_ERR_PIN, granted ? LOW : HIGH);
  if (sound) beep(granted ? 100 : 250);
  show(message);
}

void handleButton(uint32_t now) {
  const bool level = digitalRead(BTN_DIR_PIN);
  if (level != buttonRaw) {
    buttonRaw = level;
    buttonChangedAt = now;
  }
  if (level == buttonStable || now - buttonChangedAt < BUTTON_DEBOUNCE_MS) return;
  buttonStable = level;
  if (buttonStable != LOW) return;

  entering = !entering;
  if (awaitingResponse) show("Dang kiem tra the...");
  else if (!showingFeedback) showIdle();
  Serial.printf("[Gate] Chieu %s\n", entering ? "IN" : "OUT");
}

void readCard(uint32_t now) {
  if (awaitingResponse || !rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;

  char uid[21];
  constexpr char HEX_DIGITS[] = "0123456789ABCDEF";
  const size_t uidSize = rfid.uid.size;
  for (size_t i = 0; i < uidSize && i < 10; ++i) {
    const uint8_t byte = rfid.uid.uidByte[i];
    uid[2 * i] = HEX_DIGITS[byte >> 4];
    uid[2 * i + 1] = HEX_DIGITS[byte & 0x0F];
  }
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  if (!uidSize || uidSize > 10) return;
  uid[2 * uidSize] = '\0';
  if (!strcmp(uid, lastUid) && now - lastCardAt < REPEAT_CARD_MS) return;
  strcpy(lastUid, uid);
  lastCardAt = now;

  const bool canReplyNow = mqtt.online() && !mqtt.hasPendingEvents();
  JsonDocument swipe;
  swipe["ts"] = MqttLink::timestamp();
  swipe["card_uid"] = uid;
  swipe["direction"] = entering ? "IN" : "OUT";
  char payload[128];
  serializeJson(swipe, payload, sizeof(payload));
  if (!mqtt.publishEvent(SWIPE_TOPIC, payload)) {
    showResult(false, "Hang doi day. Quet lai!");
    return;
  }
  Serial.printf("[Gate] %s\n", payload);
  if (!canReplyNow) {
    showResult(false, mqtt.online() ? "Dang gui lai luot quet" : "Mat mang. Da luu luot quet");
    return;
  }

  showingFeedback = false;
  digitalWrite(LED_OK_PIN, LOW);
  digitalWrite(LED_ERR_PIN, LOW);
  awaitingResponse = true;
  swipeAt = millis();
  show("Dang kiem tra the...");
}

void handleResponse(const MqttLink::Command &command) {
  if (strcmp(command.topic, RESPONSE_TOPIC)) return;
  JsonDocument response;
  if (deserializeJson(response, command.payload)) return;
  const int count = response["free_seats"] | -1;
  if (count >= 0) freeSeats = count;
  if (!command.retained && response["granted"].is<bool>()) {
    const bool granted = response["granted"].as<bool>();
    const char *message = response["message"] | (granted ? "The hop le" : "The bi tu choi");
    showResult(granted, message, awaitingResponse);
  } else if (!showingFeedback && !awaitingResponse && count >= 0) {
    showIdle();
  }
}
}  // namespace

void setup() {
  Serial.begin(115200);
  Serial.println("[Gate] " LIB_GATE_DEVICE);
  pinMode(BTN_DIR_PIN, INPUT_PULLUP);
  pinMode(LED_OK_PIN, OUTPUT);
  pinMode(LED_ERR_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  setBuzzer(false);
  digitalWrite(LED_OK_PIN, LOW);
  digitalWrite(LED_ERR_PIN, LOW);

  displayBusReady = Wire.begin(8, 9, 50000);
  Wire.setTimeOut(30);
  initializeDisplay();
  if (!displayReady) Serial.println("[Gate] OLED khong phan hoi tai 0x3C/0x3D tren GPIO 8/9");

  SPI.begin(12, 13, 11, RC522_SS_PIN);
  rfid.PCD_Init();
  Serial.printf("[Gate] RC522 VersionReg: 0x%02X\n", rfid.PCD_ReadRegister(MFRC522::VersionReg));
  mqtt.begin(NODE);
  showIdle();
}

void loop() {
  mqtt.service();
  const uint32_t now = millis();
  if (!displayReady && now - lastDisplayAttempt >= DISPLAY_RETRY_MS) initializeDisplay();

  if (buzzing && now - buzzerAt >= buzzerMs) {
    buzzing = false;
    setBuzzer(false);
  }
  if (showingFeedback && now - feedbackAt >= FEEDBACK_MS) {
    showingFeedback = false;
    digitalWrite(LED_OK_PIN, LOW);
    digitalWrite(LED_ERR_PIN, LOW);
    showIdle();
  }
  const bool online = mqtt.online();
  if (online != wasOnline && !awaitingResponse && !showingFeedback) showIdle();
  wasOnline = online;
  handleButton(now);

  MqttLink::Command command;
  while (mqtt.read(command)) handleResponse(command);
  if (awaitingResponse && now - swipeAt >= RESPONSE_TIMEOUT_MS) showResult(false, "May chu chua phan hoi");
  readCard(now);
  delay(1);
}
