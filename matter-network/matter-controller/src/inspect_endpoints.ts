import { ClientNode, Endpoint } from "@matter/node";
import { ConcentrationMeasurement} from "@matter/main/clusters";
import {
    FixedLabelClient,
    CarbonMonoxideConcentrationMeasurementClient,
    CarbonDioxideConcentrationMeasurementClient,
    NitrogenDioxideConcentrationMeasurementClient,
    OzoneConcentrationMeasurementClient,
    Pm25ConcentrationMeasurementClient,
    FormaldehydeConcentrationMeasurementClient,
    Pm1ConcentrationMeasurementClient,
    Pm10ConcentrationMeasurementClient,
    TotalVolatileOrganicCompoundsConcentrationMeasurementClient,
    RadonConcentrationMeasurementClient,
} from "@matter/node/behaviors";
import { getDeviceId } from "./bridge.js";
import { publishToTopic, unixTimestamp } from "./mqttClient.js"; // adjust extension if needed


const MEASUREMENT_UNIT_LABELS: Record<number, string> = {
    [ConcentrationMeasurement.MeasurementUnit.Ppm]: "ppm",
    [ConcentrationMeasurement.MeasurementUnit.Ppb]: "ppb",
    [ConcentrationMeasurement.MeasurementUnit.Ppt]: "ppt",
    [ConcentrationMeasurement.MeasurementUnit.Mgm3]: "mg/m³",
    [ConcentrationMeasurement.MeasurementUnit.Ugm3]: "µg/m³",
    [ConcentrationMeasurement.MeasurementUnit.Ngm3]: "ng/m³",
    [ConcentrationMeasurement.MeasurementUnit.Pm3]: "#/m³",
    [ConcentrationMeasurement.MeasurementUnit.Bqm3]: "Bq/m³",
};

const CONCENTRATION_CLUSTERS = [
    { key: "co_unit", client: CarbonMonoxideConcentrationMeasurementClient },
    { key: "co2_unit", client: CarbonDioxideConcentrationMeasurementClient },
    { key: "no2_unit", client: NitrogenDioxideConcentrationMeasurementClient },
    { key: "o3_unit", client: OzoneConcentrationMeasurementClient },
    { key: "pm25_unit", client: Pm25ConcentrationMeasurementClient },
    { key: "hcho_unit", client: FormaldehydeConcentrationMeasurementClient },
    { key: "pm1_unit", client: Pm1ConcentrationMeasurementClient },
    { key: "pm10_unit", client: Pm10ConcentrationMeasurementClient },
    { key: "tvoc_unit", client: TotalVolatileOrganicCompoundsConcentrationMeasurementClient },
    { key: "radon_unit", client: RadonConcentrationMeasurementClient },
] as const;

type UnitKey = (typeof CONCENTRATION_CLUSTERS)[number]["key"];

export async function publishCommissionedEndpoints(peer: ClientNode) {
    const deviceId = await getDeviceId(peer);
    if (!deviceId) {
        console.warn("Skipping endpoint publish: could not resolve device_id for peer", peer.id);
        return;
    }

    const walk = async (endpoint: Endpoint) => {
        const fixedLabels = endpoint.maybeStateOf(FixedLabelClient)?.labelList ?? [];

        const findLabel = (...keys: string[]) =>
            fixedLabels.find((l) => keys.includes(l.label.toLowerCase()))?.value ?? null;

        const customParamName = findLabel("c_param_name", "name");
        const customParamUnit = findLabel("c_param_unit", "unit");

        const units: Record<UnitKey, string | null> = {
            co_unit: null,
            co2_unit: null,
            no2_unit: null,
            o3_unit: null,
            pm25_unit: null,
            hcho_unit: null,
            pm1_unit: null,
            pm10_unit: null,
            tvoc_unit: null,
            radon_unit: null,
        };

        const consoleUnits: string[] = [];
        for (const { key, client } of CONCENTRATION_CLUSTERS) {
            if (!endpoint.behaviors.has(client)) continue;
            const unitEnum = endpoint.maybeStateOf(client)?.measurementUnit;
            const unitStr =
                unitEnum !== undefined
                    ? MEASUREMENT_UNIT_LABELS[unitEnum] ?? null
                    : null;
            units[key] = unitStr;
            consoleUnits.push(`${key}: ${unitStr ?? "unset"}`);
        }

        const labelsStr =
            fixedLabels.length > 0
                ? fixedLabels.map((l) => `${l.label}=${l.value}`).join("; ")
                : "none";
        console.log(`endpoint ${endpoint.number}: fixedlabels: ${labelsStr}${consoleUnits.length ? `, ${consoleUnits.join(", ")}` : ""}`);

        const payload = {
            device_id: deviceId,
            endpoint_number: endpoint.number,
            ...units,
            custom_param_name: customParamName,
            custom_param_unit: customParamUnit,
            last_updated: unixTimestamp(new Date()),
        };

        await publishToTopic("devices/endpoints", payload).catch((err) => {
            console.error("Failed to publish metadata to MQTT:", err);
        });

        for (const child of endpoint.parts) {
            await walk(child);
        }
    };

    for (const endpoint of peer.parts) {
        await walk(endpoint);
    }
}