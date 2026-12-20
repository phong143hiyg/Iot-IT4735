#pragma once

#include <stdint.h>

#if __has_include("deploy_secrets.h")
#include "deploy_secrets.h"
#else
#include "deploy_secrets.example.h"
#endif

namespace config {

#define LIB_ZONE "A2"
#define LIB_TABLE "T05"
#define LIB_GATE "G01"
#define LIB_SEAT_DEVICE "esp32s3-t05"
#define LIB_GATE_DEVICE "esp32s3-g01"

constexpr uint16_t FSR_THRESHOLD_S01 = 800;
constexpr uint16_t FSR_THRESHOLD_S02 = 800;
constexpr uint16_t RADAR_MAX_CM = 75;
constexpr uint16_t NEARBY_DISTANCE_CM = 30;
constexpr uint8_t RADAR_ENERGY_ON = 15;
constexpr uint8_t RADAR_ENERGY_OFF = 10;
constexpr uint32_t SENSOR_REPORT_INTERVAL_MS = 1000;
constexpr uint8_t LED_BRIGHTNESS = 60;

constexpr bool BUZZER_ACTIVE_LOW = true;
// Hiệu chỉnh bằng máy đo tham chiếu. Mặc định dùng độ nhạy danh định của INMP441.
constexpr float NOISE_CALIBRATION_DB = 0.0f;

}  // namespace config
