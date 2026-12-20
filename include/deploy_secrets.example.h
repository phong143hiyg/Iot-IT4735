#pragma once

#include <stdint.h>

namespace config {

constexpr char WIFI_SSID[] = "";
constexpr char WIFI_PASS[] = "";

constexpr char MQTT_HOST[] = "192.168.1.100";
constexpr uint16_t MQTT_PORT = 1883;
constexpr char MQTT_CA_PEM[] = "";

constexpr char SEAT_MQTT_USER[] = "seat_node_01";
constexpr char SEAT_MQTT_PASS[] = "";
constexpr char GATE_MQTT_USER[] = "gate_node_01";
constexpr char GATE_MQTT_PASS[] = "";

}  // namespace config
