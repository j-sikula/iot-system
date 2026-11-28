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

const MEASUREMENT_UNIT_LABELS: Record<number, string> = {
    [ConcentrationMeasurement.MeasurementUnit.Ppm]: "ppm",
    [ConcentrationMeasurement.MeasurementUnit.Ppb]: "ppb",
    [ConcentrationMeasurement.MeasurementUnit.Ppt]: "ppt",
    [ConcentrationMeasurement.MeasurementUnit.Mgm3]: "mg/m3",
    [ConcentrationMeasurement.MeasurementUnit.Ugm3]: "ug/m3",
    [ConcentrationMeasurement.MeasurementUnit.Ngm3]: "ng/m3",
    [ConcentrationMeasurement.MeasurementUnit.Pm3]: "particles/m3",
    [ConcentrationMeasurement.MeasurementUnit.Bqm3]: "Bq/m3",
};

const CONCENTRATION_CLUSTERS = [
    { key: "co_unit", client: CarbonMonoxideConcentrationMeasurementClient },
    { key: "co2_unit", client: CarbonDioxideConcentrationMeasurementClient },
    { key: "no2_unit", client: NitrogenDioxideConcentrationMeasurementClient },
    { key: "o3_unit", client: OzoneConcentrationMeasurementClient },
    { key: "pm25_unit", client: Pm25ConcentrationMeasurementClient },
    { key: "ch2o_unit", client: FormaldehydeConcentrationMeasurementClient },
    { key: "pm1_unit", client: Pm1ConcentrationMeasurementClient },
    { key: "pm10_unit", client: Pm10ConcentrationMeasurementClient },
    { key: "tvoc_unit", client: TotalVolatileOrganicCompoundsConcentrationMeasurementClient },
    { key: "radon_unit", client: RadonConcentrationMeasurementClient },
] as const;

export function logCommissionedEndpoints(peer: ClientNode) {
    const walk = (endpoint: Endpoint) => {
        const fixedLabels = endpoint.maybeStateOf(FixedLabelClient)?.labelList ?? [];
        const labelsStr =
            fixedLabels.length > 0
                ? fixedLabels.map((l) => `${l.label}=${l.value}`).join("; ")
                : "none";

        const units: string[] = [];
        for (const { key, client } of CONCENTRATION_CLUSTERS) {
            if (!endpoint.behaviors.has(client)) continue;
            const unitEnum = endpoint.maybeStateOf(client)?.measurementUnit;
            const unitStr =
                unitEnum !== undefined
                    ? MEASUREMENT_UNIT_LABELS[unitEnum] ?? `unknown(${unitEnum})`
                    : "unset";
            units.push(`${key}: ${unitStr}`);
        }

        const parts = [`fixedlabels: ${labelsStr}`, ...units];
        console.log(`endpoint ${endpoint.number}: ${parts.join(", ")}`);

        // Recurse for bridged / composed child endpoints
        for (const child of endpoint.parts) {
            walk(child);
        }
    };

    for (const endpoint of peer.parts) {
        walk(endpoint);
    }
}