import { ClientNode, Endpoint, ServerNode } from "@matter/main";
import {
    BasicInformationClient,
    BridgedDeviceBasicInformationClient,
    DescriptorClient,
    FixedLabelBehavior,
    FixedLabelClient,
    UserLabelClient,
} from "@matter/main/behaviors";

export async function inspectNode(peer: ClientNode) {
    // Wait for construction and online/initialized state
    await peer.construction;

    if (!peer.lifecycle.isOnline) {
        await new Promise<void>(resolve => {
            peer.lifecycle.online.once(() => resolve());
        });
    }
    const basicInfo = peer.maybeStateOf(BasicInformationClient);
    console.log("Node:", basicInfo?.nodeLabel ?? basicInfo?.productName, "UUID:", basicInfo?.uniqueId);

    // Recursively walk all child endpoints (handles both simple and bridged/composed devices)
    const walkEndpoints = (endpoint: Endpoint) => {
        const number = endpoint.number;
        const endpointID = endpoint.id;
        const bridgedLabel = endpoint.maybeStateOf(BridgedDeviceBasicInformationClient)?.nodeLabel;
        const userLabels = endpoint.maybeStateOf(UserLabelClient)?.labelList;
        const fixedLabels = endpoint.maybeStateOf(FixedLabelClient)?.labelList;
        const deviceTypes = endpoint.maybeStateOf(DescriptorClient)?.deviceTypeList;

        console.log({
            endpointNumber: number,
            endpointID,
            bridgedLabel,
            userLabels,
            fixedLabels,
            deviceTypes, // Array of { deviceType: number, revision: number }
        });

        const state = endpoint.maybeStateOf(FixedLabelBehavior);
        const labelList = state?.labelList;

        for (const label of labelList ?? []) {
            console.log(`  Fixed Label: ${label.label} = ${label.value}`);
        }

        for (const child of endpoint.parts) {
            walkEndpoints(child);
        }
    };

    for (const ep of peer.parts) {
        walkEndpoints(ep);
    }
}
