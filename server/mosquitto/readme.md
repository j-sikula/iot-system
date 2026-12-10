# MQTT Broker - mosquitto
Install
```bash
sudo apt install mosquitto
```

Create password for user telegraf and grant permissions:
```bash
sudo mosquitto_passwd -c /etc/mosquitto/passwd telegraf

sudo chown root:mosquitto /etc/mosquitto/passwd
sudo chmod 640 /etc/mosquitto/passwd
```

For adding other user:
```bash
sudo mosquitto_passwd /etc/mosquitto/passwd <new_username>
```

Configuration of network - MQTT broker
```bash
sudo nano /etc/mosquitto/conf.d/network.conf
sudo systemctl restart mosquitto
```

## Debug
```bash
sudo journalctl -u mosquitto.service -n 20 --no-pager
```
