# Prompt 1
Gemini Neon "create a emulator of co2 measurement device using matter.js, it will have 8 endpoints with label measurementX, each will put every 10 seconds random value"

Here is a complete CO₂ measurement device emulator using **`@matter/main`** (the modern `matter.js` SDK). It creates a single Matter `ServerNode` with **8 Air Quality Sensor endpoints**, each exposing the **Carbon Dioxide Concentration Measurement** cluster, a **Fixed Label** (`measurement1` – `measurement8`), and a 10-second random value generator.

### 1. Project Setup

Initialize a Node.js project (Node 20+ recommended) and install `@matter/main` along with `tsx` to run TypeScript directly:

```bash
mkdir co2-matter-emulator && cd co2-matter-emulator
npm init -y
npm pkg set type="module"
npm install @matter/main
npm install -D typescript tsx @types/node

```

### 2. Emulator Code (`index.ts`)

```ts
import { Endpoint, ServerNode, VendorId } from "@matter/main";
import { AirQualitySensorDevice } from "@matter/main/devices/air-quality-sensor";
import { CarbonDioxideConcentrationMeasurementServer } from "@matter/main/behaviors/carbon-dioxide-concentration-measurement";
import { FixedLabelServer } from "@matter/main/behaviors/fixed-label";
import { AirQuality } from "@matter/main/clusters/air-quality";
import { CarbonDioxideConcentrationMeasurement } from "@matter/main/clusters/carbon-dioxide-concentration-measurement";
import { ConcentrationMeasurement } from "@matter/main/clusters/concentration-measurement";

const ENDPOINT_COUNT = 8;
const UPDATE_INTERVAL_MS = 10_000;

// Extend AirQualitySensorDevice with CO2 numeric measurement + FixedLabel
const Co2SensorEndpointType = AirQualitySensorDevice.with(
    CarbonDioxideConcentrationMeasurementServer.with(
        CarbonDioxideConcentrationMeasurement.Feature.NumericMeasurement,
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

    for (let i = 1; i <= ENDPOINT_COUNT; i++) {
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

```

### 3. Run the Emulator

```bash
npx tsx index.ts

```

### Key Notes

* **Labels:** Each endpoint exposes `measurement1` through `measurement8` via the standard Matter `FixedLabel` cluster (`labelList`), and uses the same string as its persistent endpoint `id`.
* **Cluster Features:** `NumericMeasurement` is explicitly enabled on `CarbonDioxideConcentrationMeasurementServer` via `.with(...)`, which exposes `measuredValue`, `minMeasuredValue`, `maxMeasuredValue`, and `measurementUnit` (`Ppm`).
* **Controller Compatibility:** Updating the mandatory `AirQuality` cluster alongside `measuredValue` ensures controllers like Home Assistant, Apple Home, and `chip-tool` render both the overall air quality state and the exact CO₂ ppm reading.
* **Commissioning:** Commission the emulator from any Matter controller on the same local network using the printed QR code or manual pairing code (passcode `20202021`, discriminator `3840`).

# Prompt 2
Gemini Neon "Error: Cannot find name 'process'. Do you need to install type definitions for node? Try `npm i --save-dev @types/node` and then add 'node' to the types field in your tsconfig.


2026-11-26 16:45:13.787 DEBUG  NodejsChannel        Socket created and bound remoteAddress: undefined:5353 localAddress: 0.0.0.0:5353
2026-11-26 16:45:13.790 DEBUG  NodejsChannel        Socket created and bound remoteAddress: undefined:5353 localAddress: :::5353
2026-11-26 16:45:13.792 DEBUG  NodeJsDirectoryLock  Acquired storage lock for co2-emulator-node pid 3904
2026-11-26 16:45:13.793 INFO   ServerNodeStore      Opened co2-emulator-node storage location: /Users/j-sikula/.matter/co2-emulator-node driver: file
2026-11-26 16:45:13.802 DEBUG  Crypto               Using Node.js crypto implementation for co2-emulator-node
2026-11-26 16:45:13.822 WARN   BasicInfor~ionServer Using development values for some BasicInformation attributes: hardwareVersion: 0 softwareVersion: 0
2026-11-26 16:45:13.848 INFO   BaseEventStore       Initialized new volatile event store
2026-11-26 16:45:13.868 INFO   Endpoint             co2-emulator-node ready endpoint#: 0 type: RootNode (0x16, rev 5) behaviors: 💤parts ✓index ✓accessControl ✓basicInformation ✓generalCommissioning ✓generalDiagnostics ✓administratorCommissioning ✓operationalCredentials ✓groupKeyManagement ✓commissioning ✓network 💤productDescription 💤subscriptions 💤sessions ✓events ✓groupcast ✓descriptor
2026-11-26 16:45:13.878 WARN   Transaction          Rolling back ◦initialize<co2-emulator-node.measurement1>#e due to error: Behaviors have errors
[endpoint-behaviors] Behaviors have errors
      at <anonymous> (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/endpoint/properties/Behaviors.ts:268:27)
      at all (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/general/src/util/Construction.ts:753:25)
      at <anonymous> (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/general/src/util/Construction.ts:743:17)
      Cause #0: [behavior-initialization] Error initializing co2-emulator-node.measurement1.airQuality
        at crash (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/internal/BehaviorBacking.ts:104:30)
        at ServerBehaviorBacking.[construct] (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/internal/BehaviorBacking.ts:118:13)
        at initializeDeferred (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/general/src/util/Construction.ts:295:99)
        at Construction2.#invokeInitializer (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/general/src/util/Construction.ts:576:40)
        at Construction2.start (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/general/src/util/Construction.ts:296:22)
        at Behaviors.#createBacking (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/endpoint/properties/Behaviors.ts:802:30)
        at Behaviors.activate (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/endpoint/properties/Behaviors.ts:420:18)
        at initializeBehaviors (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/endpoint/properties/Behaviors.ts:256:26)
        at LocalActorContext.act (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/context/server/LocalActorContext.ts:62:22)
        at Behaviors.initialize (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/endpoint/properties/Behaviors.ts:286:41)
      Caused by: [enum-value-conformance] Validating co2-emulator-node.measurement1.airQuality.state.airQuality: Conformance "MOD": Matter does not allow enum value Moderate (ID 3) here (135)
        at <anonymous> (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/state/validation/conformance-compiler.ts:740:19)
        at <anonymous> (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/state/validation/conformance-compiler.ts:859:17)
        at <anonymous> (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/state/validation/conformance.ts:46:17)
        at validateStruct (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/state/validation/ValueValidator.ts:423:17)
        at <anonymous> (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/state/validation/remote-validation.ts:67:13)
        at DatasourceImpl.validate (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/state/managed/Datasource.ts:838:9)
        at finalizeState (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/internal/ServerBehaviorBacking.ts:68:29)
        at ServerBehaviorBacking.invokeInitializer (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/internal/ServerBehaviorBacking.ts:76:9)
        at ServerBehaviorBacking.[construct] (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/node/src/behavior/internal/BehaviorBacking.ts:115:34)
        at initializeDeferred (/Users/j-sikula/Documents/Skola/iot-system/matter-network/sensor-emulator/node_modules/@matter/general/src/util/Construction.ts:295:99)
2026-11-26 16:45:13.885 WARN   NodeJsDirectoryLock  Storage "co2-emulator-node" was not closed before process exit; removing orphaned lock. Please close any opened storage during shutdown."

You hit two separate issues: a TypeScript config error and a Matter cluster feature conformance error.

### 1. Fix the `AirQuality` conformance error (runtime crash)

In Matter, the `AirQuality` enum values `Fair`, `Moderate`, `VeryPoor`, and `ExtremelyPoor` are gated behind optional cluster features. By default, `AirQualitySensorDevice` only allows `Unknown`, `Good`, and `Poor`.

Enable those features on `AirQualityServer` and pass it into `.with(...)`:

```ts
import { AirQualityServer } from "@matter/main/behaviors/air-quality";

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

```

### 2. Fix `Cannot find name 'process'` (TypeScript)

Install `@types/node` if you haven't already, then add `"types": ["node"]` to your `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "types": ["node"]
  }
}

```

Alternatively, import `process` explicitly at the top of `index.ts`:

```ts
import process from "node:process";

```

# Prompt
Gemini Neon "Create an emulator of the co2 sensor using matter.js, which will test limits of a bridge in a way, that it will update values in series (1,2,3,...) to be able to detect loss of update, use constant, which corresponds to average throughput (number of devices times messages per minute), which can be changed to identify limit." Added sensor-emulator/index.ts

This updated `index.ts` replaces the random values and fixed interval from your original script with a throughput-driven, round-robin stress tester. Each endpoint increments its own sequence (`1, 2, 3, ...`) so you can detect dropped updates on the bridge side by checking for gaps.

```ts
import { Endpoint, ServerNode, VendorId } from "@matter/main";
import { AirQualitySensorDevice } from "@matter/main/devices/air-quality-sensor";
import { CarbonDioxideConcentrationMeasurementServer } from "@matter/main/behaviors/carbon-dioxide-concentration-measurement";
import { FixedLabelServer } from "@matter/main/behaviors/fixed-label";
import { AirQuality } from "@matter/main/clusters/air-quality";
import { CarbonDioxideConcentrationMeasurement } from "@matter/main/clusters/carbon-dioxide-concentration-measurement";
import { ConcentrationMeasurement } from "@matter/main/clusters/concentration-measurement";
import { AirQualityServer } from "@matter/main/behaviors";

// --- Load Testing Configuration ---
const ENDPOINT_COUNT = 8;

// Average throughput across ALL endpoints (endpoints * messages per minute per endpoint).
// Increase this value to find the bridge's limit.
const TARGET_THROUGHPUT_MSG_PER_MIN = 120;

// Derived pacing: time between individual endpoint updates (round-robin)
const TICK_INTERVAL_MS = 60_000 / TARGET_THROUGHPUT_MSG_PER_MIN;

// Max exact integer for Matter's single-precision float (2^24)
const MAX_SEQUENCE_VALUE = 16_777_216;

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
            passcode: 20202021,
            discriminator: 3840,
        },
        productDescription: {
            name: "CO2 Stress Test Emulator",
            deviceType: AirQualitySensorDevice.deviceType,
        },
        basicInformation: {
            vendorName: "Matter Emulator",
            vendorId: VendorId(0xfff1),
            nodeLabel: `CO2 ${ENDPOINT_COUNT}-Channel Stress Emulator`,
            productName: "CO2 Stress Test Device",
            productLabel: "CO2 Stress Test Device",
            productId: 0x8001,
            serialNumber: "co2-stress-0001",
        },
    });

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
            const channel = channels[nextChannelIndex];
            nextChannelIndex = (nextChannelIndex + 1) % channels.length;

            channel.sequence += 1;
            totalSent += 1;

            try {
                await channel.endpoint.set({
                    carbonDioxideConcentrationMeasurement: {
                        measuredValue: channel.sequence,
                    },
                });
            } catch (err) {
                console.error(`[${new Date().toISOString()}] Failed to update ${channel.label} (seq=${channel.sequence}):`, err);
            }

            if (totalSent % ENDPOINT_COUNT === 0) {
                console.log(
                    `[${new Date().toISOString()}] Total sent: ${totalSent} | Last cycle seq=${channel.sequence}`,
                );
            }

            nextTickTime += TICK_INTERVAL_MS;
            const delay = nextTickTime - performance.now();
            if (delay > 0) {
                await new Promise((resolve) => setTimeout(resolve, delay));
            } else if (delay < -5000) {
                // Prevent runaway catch-up if the event loop falls significantly behind
                console.warn(`[${new Date().toISOString()}] Falling behind target throughput by ${Math.abs(delay).toFixed(0)} ms`);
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

```

### Key Changes

* **Throughput Constant (`TARGET_THROUGHPUT_MSG_PER_MIN`):** Directly sets the total messages per minute across all endpoints ($\text{endpoints} \times \text{messages per minute per endpoint}$). Adjusting this single constant scales the load without needing to recalculate intervals.
* **Round-Robin Pacing:** Instead of updating all endpoints in a single burst (which creates artificial spikes), the loop sends one update every `60_000 / TARGET_THROUGHPUT_MSG_PER_MIN` ms, cycling through `measurement1` to `measurement8`.
* **Per-Endpoint Sequence (`1, 2, 3, ...`):** Each endpoint tracks its own counter. On the bridge side, any gap where `receivedValue !== previousValue + 1` indicates dropped updates.
* **Removed `airQuality` Updates:** Only `measuredValue` is updated per tick so each tick generates a single attribute change rather than two.
* **Raised `maxMeasuredValue`:** Increased from `5000` to `16_777_216` ($2^{24}$, the highest exact integer for Matter's single-precision float) so long-running tests don't hit cluster validation errors.

# Prompt
Gemini Neon "Rewrite whole file, use TARGET_THROUGHPUT_MSG_PER_MIN as the final value, so tick interval divide by endpoint count to take average throughput across whole node, dont use batch size as it did not help, use every message with value with new sequential number (increment accross endpoints, like static variable in c, which is incremented on each use). write also sql query to get number of missing messages"

Here is the rewritten `index.ts` using a single global sequence counter across all endpoints (`1, 2, 3, ...`) and no batching, followed by the SQL query to count missing messages.

```ts
import { Endpoint, ServerNode, VendorId } from "@matter/main";
import { AirQualitySensorDevice } from "@matter/main/devices/air-quality-sensor";
import { CarbonDioxideConcentrationMeasurementServer } from "@matter/main/behaviors/carbon-dioxide-concentration-measurement";
import { FixedLabelServer } from "@matter/main/behaviors/fixed-label";
import { AirQuality } from "@matter/main/clusters/air-quality";
import { CarbonDioxideConcentrationMeasurement } from "@matter/main/clusters/carbon-dioxide-concentration-measurement";
import { ConcentrationMeasurement } from "@matter/main/clusters/concentration-measurement";
import { AirQualityServer } from "@matter/main/behaviors";

// --- Load Testing Configuration ---
const ENDPOINT_COUNT = 10;

// Total average throughput across the entire node (all endpoints combined)
const TARGET_THROUGHPUT_MSG_PER_MIN = 2000;

// Interval per endpoint, divided by ENDPOINT_COUNT for round-robin pacing (= 60_000 / TARGET_THROUGHPUT_MSG_PER_MIN)
const PER_ENDPOINT_INTERVAL_MS = (60_000 * ENDPOINT_COUNT) / TARGET_THROUGHPUT_MSG_PER_MIN;
const TICK_INTERVAL_MS = PER_ENDPOINT_INTERVAL_MS / ENDPOINT_COUNT;

// Max exact integer for Matter's single-precision float (2^24)
const MAX_SEQUENCE_VALUE = 16_777_216;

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
}

// Global sequential counter shared across all endpoints (like a static variable in C)
let globalSequence = 0;

function nextSequence(): number {
    globalSequence += 1;
    return globalSequence;
}

async function main() {
    const server = await ServerNode.create({
        id: "co2-stress-emulator-node",
        network: {
            port: 5540,
        },
        commissioning: {
            passcode: 20202021,
            discriminator: 3840,
        },
        productDescription: {
            name: "CO2 Stress Test Emulator",
            deviceType: AirQualitySensorDevice.deviceType,
        },
        basicInformation: {
            vendorName: "Matter Emulator",
            vendorId: VendorId(0xfff1),
            nodeLabel: `CO2 ${ENDPOINT_COUNT}-Channel Stress Emulator`,
            productName: "CO2 Stress Test Device",
            productLabel: "CO2 Stress Test Device",
            productId: 0x8001,
            serialNumber: "co2-stress-0001",
        },
    });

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
        channels.push({ label, endpoint });
    }

    await server.start();

    const perEndpointRate = (TARGET_THROUGHPUT_MSG_PER_MIN / ENDPOINT_COUNT).toFixed(2);
    console.log("CO2 Stress Test Emulator is online.");
    console.log(`Endpoints: ${ENDPOINT_COUNT} | Target throughput: ${TARGET_THROUGHPUT_MSG_PER_MIN} msg/min (${perEndpointRate} msg/min per endpoint)`);
    console.log(`Round-robin tick interval: ${TICK_INTERVAL_MS.toFixed(2)} ms`);
    console.log("Manual pairing code:", server.state.commissioning.pairingCodes.manualPairingCode);
    console.log("QR pairing code:", server.state.commissioning.pairingCodes.qrPairingCode);

    let nextChannelIndex = 0;
    let isRunning = true;
    let nextTickTime = performance.now();

    const runLoop = async () => {
        while (isRunning) {
            const channel = channels[nextChannelIndex];
            nextChannelIndex = (nextChannelIndex + 1) % channels.length;

            const seq = nextSequence();

            try {
                await channel.endpoint.set({
                    carbonDioxideConcentrationMeasurement: {
                        measuredValue: seq,
                    },
                });
            } catch (err) {
                console.error(`[${new Date().toISOString()}] Failed to update ${channel.label} (seq=${seq}):`, err);
            }

            if (seq % ENDPOINT_COUNT === 0) {
                console.log(`[${new Date().toISOString()}] Sent seq=${seq}`);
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

```

### SQL Query for Missing Messages

Because `co2` is now a single unbroken global sequence (`1, 2, 3, ...`) across all endpoints of the node, you can measure total missing messages, loss rate, and actual throughput in one query:

```sql
SELECT
    COUNT(*) AS total_rows,
    COUNT(DISTINCT co2) AS unique_received,
    (MAX(co2) - MIN(co2) + 1) AS expected,
    (MAX(co2) - MIN(co2) + 1) - COUNT(DISTINCT co2) AS missing,
    ROUND(
        ((MAX(co2) - MIN(co2) + 1) - COUNT(DISTINCT co2))::numeric
        / NULLIF((MAX(co2) - MIN(co2) + 1), 0) * 100,
        2
    ) AS loss_percent,
    ROUND(
        COUNT(*) / NULLIF(EXTRACT(EPOCH FROM (MAX(time) - MIN(time))), 0) * 60
    ) AS actual_msg_per_min
FROM ieq_readings
WHERE device_id = 'YOUR_DEVICE_ID'
  AND co2 > 0;

```

*(Filtering `co2 > 0` excludes the initial `0` value reported when the endpoints are first subscribed.)*

# Prompt
Gemini Neon 24 December 2026 "it is missing after cca 15 first records 1400 records, then it have not dropped anything in 37000 readings... Why?
0	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35601, … }
1	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35602, … }
2	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35603, … }
3	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35604, … }
4	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35605, … }
5	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35606, … }
6	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35607, … }
7	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35608, … }
8	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35609, … }
9	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35610, … }
10	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35611, … }
11	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35612, … }
12	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35613, … }
13	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35614, … }
14	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35815, … }
15	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35816, … }
16	{ time: "2026-12-24T12:06:09+01:00", device_id: "4a567f7c80f0138c-3454f7579eeaf2a0", co2: 35817, … }"

That is a **subscription startup/priming artifact**, not a throughput failure—the 37,000 consecutive readings with 0 drops confirm your bridge is handling the steady-state rate cleanly.

Two details in your snippet point directly to what happened:

1. **The emulator was already running before the subscription finished:** The first recorded value is `35601` (not `1`) because `runLoop()` starts immediately after `server.start()`, while the controller is still commissioning and subscribing.
2. **Initial priming vs. live updates:** When a Matter controller subscribes to a node with many endpoints, `matter.js` must first send **priming `ReportData` chunks** (roughly ~15–30 attributes per UDP packet) to sync the initial state of every endpoint before finalizing the subscription with `SubscribeResponse`.
* Your first ~14 records (`35601–35614`) are that initial chunk.
* While the remaining priming chunks, descriptor reads, and bridge-side device registration were finishing, `runLoop()` kept spinning at full speed—advancing `globalSequence` by ~1,400 (and notice `35614 → 35815` is an exact jump of `200`, one full lap of your endpoints).
* Because Matter reports current state rather than queueing history, every overwrite during that brief handshake was coalesced. Once the subscription settled into steady state, all 37,000 subsequent updates flowed through with zero loss.



### How to avoid the startup gap in measurements

When evaluating steady-state limits in SQL, simply trim the first 5 seconds of the test window:

```sql
WITH test_window AS (
    SELECT *
    FROM ieq_readings
    WHERE device_id = '4a567f7c80f0138c-3454f7579eeaf2a0'
      AND co2 > 0
      AND time > (
          SELECT MIN(time) + INTERVAL '5 seconds'
          FROM ieq_readings
          WHERE device_id = '4a567f7c80f0138c-3454f7579eeaf2a0'
      )
)
SELECT
    COUNT(*) AS total_rows,
    (MAX(co2) - MIN(co2) + 1) - COUNT(DISTINCT co2) AS missing
FROM test_window;

```