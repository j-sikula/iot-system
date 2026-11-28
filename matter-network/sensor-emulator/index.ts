import { Endpoint, ServerNode, VendorId } from "@matter/main";
import { AirQualitySensorDevice } from "@matter/main/devices/air-quality-sensor";
import { CarbonDioxideConcentrationMeasurementServer } from "@matter/main/behaviors/carbon-dioxide-concentration-measurement";
import { FixedLabelServer } from "@matter/main/behaviors/fixed-label";
import { AirQuality } from "@matter/main/clusters/air-quality";
import { CarbonDioxideConcentrationMeasurement } from "@matter/main/clusters/carbon-dioxide-concentration-measurement";
import { ConcentrationMeasurement } from "@matter/main/clusters/concentration-measurement";
import { AirQualityServer, RadonConcentrationMeasurementServer } from "@matter/main/behaviors";
import { RadonConcentrationMeasurement } from "@matter/main/clusters/radon-concentration-measurement";

const ENDPOINT_COUNT = 8;
const UPDATE_INTERVAL_MS = 30_000;

// Extend AirQualitySensorDevice with CO2 numeric measurement + FixedLabel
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

const CustomEndpointType = AirQualitySensorDevice.with(
    AirQualityServer.with(
        AirQuality.Feature.Fair,
        AirQuality.Feature.Moderate,
        AirQuality.Feature.VeryPoor,
        AirQuality.Feature.ExtremelyPoor,
    ),
    RadonConcentrationMeasurementServer.with(
        RadonConcentrationMeasurement.Feature.NumericMeasurement,
    ),

    FixedLabelServer,
);

function randomCo2Ppm(min = 400, max = 2000): number {
    return Math.round(min + Math.random() * (max - min));
}

function co2ToAirQuality(ppm: number): AirQuality.AirQualityEnum {
    if (ppm < 600) return AirQuality.AirQualityEnum.Good;
    if (ppm < 800) return AirQuality.AirQualityEnum.Fair;
    if (ppm < 1000) return AirQuality.AirQualityEnum.Moderate;
    if (ppm < 1500) return AirQuality.AirQualityEnum.Poor;
    if (ppm < 2000) return AirQuality.AirQualityEnum.VeryPoor;
    return AirQuality.AirQualityEnum.ExtremelyPoor;
}

async function main() {
    // 1. Create the Matter ServerNode
    const server = await ServerNode.create({
        id: "co2-emulator-node",
        network: {
            port: 5540,
        },
        commissioning: {
            passcode: 20202021,
            discriminator: 3840,
        },
        productDescription: {
            name: "CO2 Measurement Emulator",
            deviceType: AirQualitySensorDevice.deviceType,
        },
        basicInformation: {
            vendorName: "Matter Emulator",
            vendorId: VendorId(0xfff1),
            nodeLabel: "CO2 8-Channel Emulator",
            productName: "CO2 Measurement Device",
            productLabel: "CO2 Measurement Device",
            productId: 0x8001,
            serialNumber: "co2-emu-0001",
        },
    });

    // 2. Create and attach 8 endpoints labeled measurement1..measurement8
    const endpoints: Array<{ label: string; endpoint: Endpoint<typeof Co2SensorEndpointType> }> = [];

    for (let i = 1; i <= ENDPOINT_COUNT - 1; i++) {
        const label = `measurement${i}`;
        const initialPpm = randomCo2Ppm();

        const endpoint = new Endpoint(Co2SensorEndpointType, {
            id: label,
            fixedLabel: {
                labelList: [{ label: "name", value: label }],
            },
            airQuality: {
                airQuality: co2ToAirQuality(initialPpm),
            },
            carbonDioxideConcentrationMeasurement: {
                measuredValue: initialPpm,
                minMeasuredValue: 0,
                maxMeasuredValue: 5000,
                measurementUnit: ConcentrationMeasurement.MeasurementUnit.Ppm,
                measurementMedium: ConcentrationMeasurement.MeasurementMedium.Air,
            },
        });

        await server.add(endpoint);
        endpoints.push({ label, endpoint });
    }

    const label = `apparent power`;
    const endpointCustom = new Endpoint(CustomEndpointType, {
        id: `measurement${ENDPOINT_COUNT}`,
        fixedLabel: {
            labelList: [{ label: "custom", value: "1" }, { label: "c_param_name", value: label }, { label: "c_param_unit", value: "kVA" }], // Custom label to indicate this is a custom parameter
        },
        airQuality: {
            airQuality: AirQuality.AirQualityEnum.Fair,
        },
        radonConcentrationMeasurement: {
            measuredValue: 50,
            minMeasuredValue: 0,
            maxMeasuredValue: 1000,
            measurementUnit: ConcentrationMeasurement.MeasurementUnit.Ppm,
            measurementMedium: ConcentrationMeasurement.MeasurementMedium.Air,
        },
    });

    await server.add(endpointCustom);



    // 3. Bring the node online (non-blocking so our interval can run)
    await server.start();

    console.log("CO2 Emulator is online.");
    console.log("Manual pairing code:", server.state.commissioning.pairingCodes.manualPairingCode);
    console.log("QR pairing code:", server.state.commissioning.pairingCodes.qrPairingCode);

    // 4. Push a random CO2 value to each endpoint every 10 seconds
    const timer = setInterval(async () => {
        const readings: string[] = [];

        for (const { label, endpoint } of endpoints) {
            const ppm = randomCo2Ppm();
            await endpoint.set({
                carbonDioxideConcentrationMeasurement: {
                    measuredValue: ppm,
                },
                airQuality: {
                    airQuality: co2ToAirQuality(ppm),
                },
            });
            readings.push(`${label}=${ppm}ppm`);
        }

        endpointCustom.set({
            radonConcentrationMeasurement: {
                measuredValue: (Math.random() * 100), // Random customvalue between 0 and 100, test floating point handling
            },
        });
        readings.push(`measurement${ENDPOINT_COUNT}=${endpointCustom.state.radonConcentrationMeasurement.measuredValue}ppm`);

        console.log(`[${new Date().toISOString()}] Updated: ${readings.join(", ")}`);
    }, UPDATE_INTERVAL_MS);

    // 5. Graceful shutdown
    const shutdown = async () => {
        clearInterval(timer);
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

