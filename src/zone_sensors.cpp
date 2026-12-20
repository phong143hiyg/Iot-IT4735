#include "zone_sensors.h"

#include "deploy_config.h"
#include "mqtt_link.h"

#include <ArduinoJson.h>
#include <BH1750.h>
#include <SensirionI2cSht3x.h>
#include <Wire.h>
#include <cmath>
#include <driver/gpio.h>
#include <driver/i2s_std.h>
#include <esp_timer.h>
#include <soc/gpio_reg.h>

namespace {
constexpr char ENV_TOPIC[] = "lib/" LIB_ZONE "/env";
constexpr char NOISE_TOPIC[] = "lib/" LIB_ZONE "/noise";
constexpr uint32_t SENSOR_RETRY_MS = 5000;
constexpr uint32_t NOISE_MAX_AGE_MS = 5000;
constexpr gpio_num_t I2C_SDA = GPIO_NUM_8;
constexpr gpio_num_t I2C_SCL = GPIO_NUM_9;
constexpr gpio_num_t MIC_WS = GPIO_NUM_10;
constexpr gpio_num_t MIC_SCK = GPIO_NUM_11;
constexpr gpio_num_t MIC_SD = GPIO_NUM_12;
constexpr uint32_t SAMPLE_RATE = 16000;
constexpr uint32_t NOISE_AVERAGE_SECONDS = 60;
constexpr double FULL_SCALE_24_BIT = 8388608.0;
// INMP441 có độ nhạy danh định -26 dBFS tại 94 dB SPL.
constexpr double SPL_OFFSET = 94.0 + 26.0;

SensirionI2cSht3x sht31;
BH1750 bh1750;
i2s_chan_handle_t mic = nullptr;
bool climateReady = false;
bool lightReady = false;
bool i2cReady = false;
int16_t lastClimateError = 0;
uint32_t lastSensorAttempt = 0;
uint32_t lastReport = 0;

struct AudioSlot {
  double sum = 0;
  double squares = 0;
  uint32_t nonzero = 0;

  void add(int32_t word) {
    // INMP441 xuất 24 bit có dấu ở đầu slot 32 bit.
    const double sample = (word >> 8) / FULL_SCALE_24_BIT;
    sum += sample;
    squares += sample * sample;
    nonzero += sample != 0;
  }

  double power() const {
    if (nonzero < SAMPLE_RATE * 9 / 10) return 0;
    const double mean = sum / SAMPLE_RATE;
    return fmax(0.0, squares / SAMPLE_RATE - mean * mean);
  }
};

AudioSlot leftSlot;
AudioSlot rightSlot;
enum class MicSignal { Unknown, Missing, Left, Right };
MicSignal micSignal = MicSignal::Unknown;
uint32_t windowSamples = 0;
double noiseWindows[NOISE_AVERAGE_SECONDS] = {};
double noisePower = 0;
double lastNoisePower = 0;
uint32_t noiseWindowIndex = 0;
uint32_t validNoiseWindows = 0;
uint32_t lastNoiseWindow = 0;
uint32_t lastMicRead = 0;

bool respondsAt(uint8_t address) {
  Wire.beginTransmission(address);
  return Wire.endTransmission() == 0;
}

bool readClimate(float &temperature, float &humidity) {
  const int16_t error = sht31.measureSingleShot(REPEATABILITY_HIGH, false, temperature, humidity);
  if (error && error != lastClimateError) {
    char message[80];
    errorToString(error, message, sizeof(message));
    Serial.printf("[I2C] SHT31: %s\n", message);
  }
  lastClimateError = error;
  return error == 0;
}

void initializeI2cSensors() {
  lastSensorAttempt = millis();
  if (!i2cReady) return;

  if (!climateReady) {
    for (const uint8_t address : {0x44, 0x45}) {
      if (!respondsAt(address)) continue;
      sht31.begin(Wire, address);
      float temperature, humidity;
      if (readClimate(temperature, humidity)) {
        climateReady = true;
        Serial.printf("[I2C] SHT31 0x%02X: %.1f C, %.1f %%RH\n", address, temperature, humidity);
        break;
      }
    }
  }
  if (!lightReady) {
    for (const uint8_t address : {0x23, 0x5C}) {
      if (respondsAt(address) && bh1750.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, address, &Wire)) {
        lightReady = true;
        Serial.printf("[I2C] BH1750 san sang tai 0x%02X\n", address);
        break;
      }
    }
  }
}

void logI2cDevices() {
  const int sda = gpio_get_level(I2C_SDA);
  const int scl = gpio_get_level(I2C_SCL);
  Serial.printf("[I2C] GPIO 8 SDA=%d, GPIO 9 SCL=%d khi bus ranh\n", sda, scl);
  if (!sda || !scl) return;

  size_t count = 0;
  for (uint8_t address = 0x08; address <= 0x77; ++address) {
    if (respondsAt(address)) {
      Serial.printf("[I2C] Thiet bi phan hoi tai 0x%02X\n", address);
      ++count;
    }
  }
  if (!count) Serial.println("[I2C] Khong co dia chi nao phan hoi");
}

bool beginMicrophone() {
  i2s_chan_config_t channel = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_AUTO, I2S_ROLE_MASTER);
  // Giữ đủ dữ liệu qua các lần đọc I2C trong vòng lặp.
  channel.dma_desc_num = 8;
  channel.dma_frame_num = 256;
  if (i2s_new_channel(&channel, nullptr, &mic) != ESP_OK) return false;

  i2s_std_config_t bus = {};
  bus.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(SAMPLE_RATE);
  bus.slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO);
  bus.gpio_cfg.mclk = I2S_GPIO_UNUSED;
  bus.gpio_cfg.bclk = MIC_SCK;
  bus.gpio_cfg.ws = MIC_WS;
  bus.gpio_cfg.dout = I2S_GPIO_UNUSED;
  bus.gpio_cfg.din = MIC_SD;

  if (i2s_channel_init_std_mode(mic, &bus) == ESP_OK &&
      gpio_set_pull_mode(MIC_SD, GPIO_PULLDOWN_ONLY) == ESP_OK && i2s_channel_enable(mic) == ESP_OK) {
    lastMicRead = millis();
    return true;
  }
  i2s_del_channel(mic);
  mic = nullptr;
  return false;
}

double noiseLevelDb(double power) {
  const double noise = 10.0 * log10(power) + SPL_OFFSET + config::NOISE_CALIBRATION_DB;
  return round(noise * 10) / 10;
}

void logMicrophonePins() {
  gpio_input_enable(MIC_SCK);
  gpio_input_enable(MIC_WS);
  const uint32_t initial = REG_READ(GPIO_IN_REG);
  uint32_t changed = 0;
  const int64_t until = esp_timer_get_time() + 4000;
  do {
    changed |= REG_READ(GPIO_IN_REG) ^ initial;
  } while (esp_timer_get_time() < until);
  Serial.printf("[INMP441] Chan GPIO trong 4 ms SCK=%s WS=%s SD=%s (SD=%d)\n",
                changed & (1U << MIC_SCK) ? "doi muc" : "co dinh",
                changed & (1U << MIC_WS) ? "doi muc" : "co dinh",
                changed & (1U << MIC_SD) ? "doi muc" : "co dinh", gpio_get_level(MIC_SD));
}

void publishNoiseWindow(MqttLink &mqtt, int64_t timestamp, double power) {
  if (!mqtt.online()) return;
  JsonDocument report;
  report["ts"] = timestamp;
  report["noise_db"] = nullptr;
  if (power > 0) report["noise_db"] = noiseLevelDb(power);
  char payload[80];
  serializeJson(report, payload, sizeof(payload));
  mqtt.publishTelemetry(NOISE_TOPIC, payload);
}

void sampleMicrophone() {
  if (!mic) return;
  int32_t samples[256][2];
  size_t bytesRead = 0;
  const esp_err_t result = i2s_channel_read(mic, samples, sizeof(samples), &bytesRead, 0);
  const uint32_t now = millis();
  const size_t framesRead = bytesRead / sizeof(samples[0]);
  if (framesRead) {
    lastMicRead = now;
  } else if (now - lastMicRead >= NOISE_MAX_AGE_MS) {
    Serial.printf("[INMP441] Khong nhan duoc khung I2S (%s)\n", esp_err_to_name(result));
    lastMicRead = now;
    leftSlot = {};
    rightSlot = {};
    windowSamples = 0;
  }
  for (size_t i = 0; i < framesRead; ++i) {
    leftSlot.add(samples[i][0]);
    rightSlot.add(samples[i][1]);
    if (++windowSamples < SAMPLE_RATE) continue;

    const double leftPower = leftSlot.power();
    const double rightPower = rightSlot.power();
    const bool useLeft = leftPower > 0;
    const double power = useLeft ? leftPower : rightPower;
    const MicSignal signal = power == 0 ? MicSignal::Missing : useLeft ? MicSignal::Left : MicSignal::Right;
    if (signal != micSignal) {
      micSignal = signal;
      const char *channel = signal == MicSignal::Left ? "L" : signal == MicSignal::Right ? "R" : "khong co";
      Serial.printf("[INMP441] Tin hieu I2S %s (mau khac 0 L=%lu R=%lu / %lu)\n", channel,
                    static_cast<unsigned long>(leftSlot.nonzero), static_cast<unsigned long>(rightSlot.nonzero),
                    static_cast<unsigned long>(SAMPLE_RATE));
      if (signal == MicSignal::Missing) logMicrophonePins();
    }

    lastNoisePower = power;
    double &oldPower = noiseWindows[noiseWindowIndex];
    if (oldPower > 0) --validNoiseWindows;
    if (power > 0) ++validNoiseWindows;
    noisePower += power - oldPower;
    oldPower = power;
    noiseWindowIndex = (noiseWindowIndex + 1) % NOISE_AVERAGE_SECONDS;
    if (power > 0) lastNoiseWindow = now;
    leftSlot = {};
    rightSlot = {};
    windowSamples = 0;
  }
}
}  // namespace

void beginZoneSensors() {
  i2cReady = Wire.begin(I2C_SDA, I2C_SCL, 50000);
  if (i2cReady) {
    Wire.setTimeOut(30);
    delay(20);
    initializeI2cSensors();
    if (!climateReady || !lightReady) logI2cDevices();
  } else {
    Serial.println("[I2C] Khong khoi tao duoc bus GPIO 8/9");
  }
  Serial.printf("[Zone] SHT31=%d BH1750=%d INMP441=%d\n", climateReady, lightReady, beginMicrophone());
  lastReport = millis();
}

void serviceZoneSensors(MqttLink &mqtt) {
  sampleMicrophone();
  const uint32_t now = millis();
  if ((!climateReady || !lightReady) && now - lastSensorAttempt >= SENSOR_RETRY_MS) {
    initializeI2cSensors();
  }
  if (now - lastReport < config::SENSOR_REPORT_INTERVAL_MS) return;
  lastReport = now;

  const int64_t timestamp = MqttLink::timestamp();
  JsonDocument report;
  report["ts"] = timestamp;
  report["temp"] = nullptr;
  report["hum"] = nullptr;
  report["lux"] = nullptr;
  report["noise_db"] = nullptr;

  float temperature, humidity;
  if (climateReady) {
    if (readClimate(temperature, humidity)) {
      report["temp"] = roundf(temperature * 10) / 10;
      report["hum"] = roundf(humidity * 10) / 10;
    } else {
      climateReady = false;
      Serial.println("[I2C] Mat phan hoi SHT31");
    }
  }
  if (lightReady && bh1750.measurementReady(true)) {
    const float lux = bh1750.readLightLevel();
    if (isfinite(lux) && lux >= 0) {
      report["lux"] = lroundf(lux);
    } else {
      lightReady = false;
      Serial.println("[I2C] Mat phan hoi BH1750");
    }
  }
  const bool noiseFresh = lastNoisePower > 0 && now - lastNoiseWindow < NOISE_MAX_AGE_MS;
  if (noiseFresh && noisePower > 0) {
    report["noise_db"] = noiseLevelDb(noisePower / validNoiseWindows);
  }
  char payload[160];
  serializeJson(report, payload, sizeof(payload));
  mqtt.publishTelemetry(ENV_TOPIC, payload);
  publishNoiseWindow(mqtt, timestamp, noiseFresh ? lastNoisePower : 0);
  Serial.printf("[Zone] %s\n", payload);
}
