import json
import time
import paho.mqtt.client as mqtt
import secret  # Import the secret module for the password

# Broker configuration
BROKER_ADDRESS = "iot-system.dynv6.net"
BROKER_PORT = 8883
TOPIC = "telemetry/ieq"

# Throughput test configuration
MESSAGES_PER_MINUTE = 400000  # e.g., 600 MPM = 10 messages/sec
DURATION_SECONDS = 30      # Set to None to run indefinitely until Ctrl+C
QOS = 1                    # 0 = at most once, 1 = at least once

# Initialize client (compatible with both paho-mqtt v1.x and v2.x)
if hasattr(mqtt, "CallbackAPIVersion"):
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
else:
    client = mqtt.Client()

client.username_pw_set(username="telegraf", password=secret.PASSWORD)
client.tls_set(ca_certs=None)  # Uses OS default trusted Root Certificates

interval = 60.0 / MESSAGES_PER_MINUTE
packet_number = 0

try:
    print(f"Connecting securely to {BROKER_ADDRESS}:{BROKER_PORT}...")
    client.connect(BROKER_ADDRESS, BROKER_PORT, keepalive=60)
    client.loop_start()  # Background thread for network I/O

    print(f"Starting throughput test: {MESSAGES_PER_MINUTE} msg/min (interval: {interval:.4f}s)")
    start_time = time.perf_counter()
    next_send_time = start_time

    while True:
        now = time.perf_counter()
        if DURATION_SECONDS is not None and (now - start_time) >= DURATION_SECONDS:
            break

        packet_number += 1
        payload = json.dumps({
            "device_id": "test_throughput1-400000MPM",
            "timestamp_unix": int(time.time()),
            "co": packet_number
        })

        client.publish(TOPIC, payload, qos=QOS)

        # Drift-free pacing to keep MPM constant
        next_send_time += interval
        sleep_time = next_send_time - time.perf_counter()
        if sleep_time > 0:
            time.sleep(sleep_time)

except KeyboardInterrupt:
    print("\nTest stopped by user.")
except Exception as e:
    print(f"Error during throughput test: {e}")
finally:
    elapsed = time.perf_counter() - start_time if packet_number > 0 else 0
    client.loop_stop()
    client.disconnect()
    actual_mpm = (packet_number / elapsed * 60) if elapsed > 0 else 0
    print(f"Finished. Sent {packet_number} packets in {elapsed:.2f}s ({actual_mpm:.1f} msg/min).")