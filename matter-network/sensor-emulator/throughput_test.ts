import { Endpoint, ServerNode, VendorId } from "@matter/main";
import { AirQualitySensorDevice } from "@matter/main/devices/air-quality-sensor";
import { CarbonDioxideConcentrationMeasurementServer } from "@matter/main/behaviors/carbon-dioxide-concentration-measurement";
import { FixedLabelServer } from "@matter/main/behaviors/fixed-label";
import { AirQuality } from "@matter/main/clusters/air-quality";
import { CarbonDioxideConcentrationMeasurement } from "@matter/main/clusters/carbon-dioxide-concentration-measurement";
import { ConcentrationMeasurement } from "@matter/main/clusters/concentration-measurement";
import { AirQualityServer } from "@matter/main/behaviors";

// --- Load Testing Configuration ---
const ENDPOINT_COUNT = 200;

// Average throughput across ALL endpoints (endpoints * messages per minute per endpoint).
// Increase this value to find the bridge's limit.
const TARGET_THROUGHPUT_MSG_PER_MIN = 50000;

const BATCH_SIZE = 10; // update 10 endpoints per tick
const TICK_INTERVAL_MS = (60_000 / TARGET_THROUGHPUT_MSG_PER_MIN) * BATCH_SIZE;

// Max exact integer for Matter's single-precision float (2^24)
const MAX_SEQUENCE_VALUE = 16_777_216;

// view https://api.iot-system.dynv6.net/ieq_readings?order=co2.asc&device_id=eq.4a567f7c80f0138c-3453ebe50b452133

const Co2SensorEndpointType = AirQualitySensorDevice.with(
    AirQualityServer.with(
        AirQuality.Feature.Fair,
        AirQuality.Feature.Moderate,
        AirQuality.Feature.VeryPoor,
        AirQuality.Feature.ExtremelyPoor,
    ),
    CarbonDioxideConcentrationMeasurementServer.with(
        CarbonDioxideConcentrationMeasurement.Feature.NumericMeasurement,
    ),
    FixedLabelServer,
);

interface SensorChannel {
    label: string;
    endpoint: Endpoint<typeof Co2SensorEndpointType>;
    sequence: number;
}

async function main() {

    const server = await ServerNode.create({
        id: "co2-stress-emulator-node",
        network: {
            port: 5540,
        },
        commissioning: {
            passcode: 20202022,
            discriminator: 3840,
        },
        productDescription: {
            name: "CO2 Stress Test Emulator",
            deviceType: AirQualitySensorDevice.deviceType,
        },
        basicInformation: {
            vendorName: "Matter Emulator",
            vendorId: VendorId(0xfff2),
            nodeLabel: `CO2 ${ENDPOINT_COUNT}-Channel Stress Emulator`,
            productName: "CO2 Stress Test Device1",
            productLabel: "CO2 Stress Test Device1",
            productId: 0x8001,
            serialNumber: "co2-stress-0002",
        },
    });

    await server.erase();

    const channels: SensorChannel[] = [];

    for (let i = 1; i <= ENDPOINT_COUNT; i++) {
        const label = `measurement${i}`;

        const endpoint = new Endpoint(Co2SensorEndpointType, {
            id: label,
            fixedLabel: {
                labelList: [{ label: "name", value: label }],
            },
            airQuality: {
                airQuality: AirQuality.AirQualityEnum.Good,
            },
            carbonDioxideConcentrationMeasurement: {
                measuredValue: 0,
                minMeasuredValue: 0,
                maxMeasuredValue: MAX_SEQUENCE_VALUE,
                measurementUnit: ConcentrationMeasurement.MeasurementUnit.Ppm,
                measurementMedium: ConcentrationMeasurement.MeasurementMedium.Air,
            },
        });

        await server.add(endpoint);
        channels.push({ label, endpoint, sequence: 0 });
    }

    await server.start();

    const perEndpointRate = (TARGET_THROUGHPUT_MSG_PER_MIN / ENDPOINT_COUNT).toFixed(2);
    console.log("CO2 Stress Test Emulator is online.");
    console.log(`Endpoints: ${ENDPOINT_COUNT} | Target throughput: ${TARGET_THROUGHPUT_MSG_PER_MIN} msg/min (${perEndpointRate} msg/min per endpoint)`);
    console.log(`Round-robin tick interval: ${TICK_INTERVAL_MS.toFixed(2)} ms`);
    console.log("Manual pairing code:", server.state.commissioning.pairingCodes.manualPairingCode);
    console.log("QR pairing code:", server.state.commissioning.pairingCodes.qrPairingCode);

    let nextChannelIndex = 0;
    let totalSent = 0;
    let isRunning = true;
    let nextTickTime = performance.now();

    // Drift-compensated loop to maintain accurate average throughput under load
   const runLoop = async () => {
        while (isRunning) {
            const batchPromises: Promise<void>[] = [];

            for (let b = 0; b < BATCH_SIZE; b++) {
                const channel = channels[nextChannelIndex];
                nextChannelIndex = (nextChannelIndex + 1) % channels.length;

                channel.sequence += 1;
                totalSent += 1;

                const seq = channel.sequence;
                batchPromises.push(
                    channel.endpoint
                        .set({
                            carbonDioxideConcentrationMeasurement: {
                                measuredValue: seq,
                            },
                        })
                        .catch((err) => {
                            console.error(
                                `[${new Date().toISOString()}] Failed to update ${channel.label} (seq=${seq}):`,
                                err,
                            );
                        }),
                );
            }

            await Promise.all(batchPromises);

            if (totalSent % ENDPOINT_COUNT < BATCH_SIZE) {
                console.log(
                    `[${new Date().toISOString()}] Total sent: ${totalSent} | Target: ${TARGET_THROUGHPUT_MSG_PER_MIN} msg/min`,
                );
            }

            nextTickTime += TICK_INTERVAL_MS;
            const delay = nextTickTime - performance.now();
            if (delay > 0) {
                await new Promise((resolve) => setTimeout(resolve, delay));
            } else if (delay < -5000) {
                console.warn(
                    `[${new Date().toISOString()}] Falling behind target throughput by ${Math.abs(delay).toFixed(0)} ms`,
                );
                nextTickTime = performance.now();
            }
        }
    };

    runLoop();

    const shutdown = async () => {
        isRunning = false;
        await server.close();
        process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});