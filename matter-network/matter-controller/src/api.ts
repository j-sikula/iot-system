import express from "express";
import { ServerNode } from "@matter/node";
import { ManualPairingCodeCodec, NodeId } from "@matter/main/types";
import { GeneralCommissioning } from "@matter/main/clusters";
import { FabricAuthority } from "@matter/protocol";
import { BasicInformationClient } from "@matter/node/behaviors";
import { unixTimestamp, publishToTopic } from "./mqttClient.js"; // adjust extension if needed
import { publishCommissionedEndpoints } from "./inspect_endpoints.js"; // adjust extension if needed
import path from "path";
import { fileURLToPath } from "url";

const THREAD_NETWORK_NAME = "OpenThread-049a"; // From `ot-ctl networkname`
const THREAD_DATASET_HEX = "0e080000000000010000000300001535060004001fffe002080a2824cc1be4eb7a0708fdc7f24f1fbf8ed505105b9a15554689dfcbdb820643dc41e7a9030f4f70656e5468726561642d303439610102049a041017f1751808313ae1bc9d5480ad5e97180c0402a0f7f8"; // From `ot-ctl dataset active -x`

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Extracted commissioning function
async function commissionSensor(serverNode: ServerNode, passcode: number, shortDiscriminator?: number) {
    if (shortDiscriminator === undefined) {
        throw new Error("Invalid pairing code: missing short discriminator.");
    }

    // Generate a custom Node ID for the new device, as based on the current timestamp and a random component it is unlikely to collide with existing Node IDs in the network.
    const customNodeId = (BigInt(Date.now()) << 21n) | BigInt(Math.floor(Math.random() * 0x200000));

    const peer = await serverNode.peers.commission({
        nodeId: NodeId(customNodeId),
        passcode: passcode,
        shortDiscriminator: shortDiscriminator,
        discoveryCapabilities: { ble: true, onIpNetwork: true },
        threadNetwork: {
            networkName: THREAD_NETWORK_NAME,
            operationalDataset: THREAD_DATASET_HEX
        },
        regulatoryLocation: GeneralCommissioning.RegulatoryLocationType.IndoorOutdoor,
        regulatoryCountryCode: "XX",
        autoSubscribe: true
    });

    const fabricAuthority = await serverNode.env.load(FabricAuthority);
    const fabric = await fabricAuthority.defaultFabric({ adminFabricLabel: "IEQ Pi Bridge" });

    // 1. Compressed Fabric ID (8-byte Uint8Array -> 16-char hex string)
    const globalFabricId = fabric.config.globalId;
    const nodeId = peer.state.commissioning.peerAddress?.nodeId;

    return {peer, nodeUUID: nodeId, fabricUUID: globalFabricId };
}

// Removes this controller's fabric from an online node and deletes it from serverNode.peers
async function decommissionSensor(serverNode: ServerNode, nodeIdStr: string) {
    let targetNodeId: NodeId;
    try {
        targetNodeId = NodeId(BigInt(nodeIdStr));
    } catch {
        throw Object.assign(new Error(`Invalid Node ID: ${nodeIdStr}`), { statusCode: 400 });
    }

    let targetPeer;
    for (const peer of serverNode.peers) {
        if (peer.state.commissioning.peerAddress?.nodeId === targetNodeId) {
            targetPeer = peer;
            break;
        }
    }

    if (!targetPeer) {
        throw Object.assign(new Error(`Node ${nodeIdStr} not found.`), { statusCode: 404 });
    }

    if (!targetPeer.lifecycle.isOnline) {
        throw Object.assign(
            new Error(`Node ${nodeIdStr} is offline. Device must be online to remove its fabric.`),
            { statusCode: 409 }
        );
    }

    // Sends OperationalCredentials.removeFabric to the device and removes the peer locally
    await targetPeer.decommission();

    return { nodeId: targetNodeId.toString() };
}

// Function to force delete a device from the fabric without sending a decommission command to the device.
//  This is useful for devices that are offline or unresponsive. Use with caution, as this will remove the device from the fabric without its consent.
// Update deleteDeviceFromFabric to ensure it is only used on offline nodes
async function deleteDeviceFromFabric(serverNode: ServerNode, nodeIdStr: string) {
    let targetNodeId: NodeId;
    try {
        targetNodeId = NodeId(BigInt(nodeIdStr));
    } catch {
        throw Object.assign(new Error(`Invalid Node ID: ${nodeIdStr}`), { statusCode: 400 });
    }

    let targetPeer;
    for (const peer of serverNode.peers) {
        if (peer.state.commissioning.peerAddress?.nodeId === targetNodeId) {
            targetPeer = peer;
            break;
        }
    }

    if (!targetPeer) {
        throw Object.assign(new Error(`Node ${nodeIdStr} not found.`), { statusCode: 404 });
    }

    if (targetPeer.lifecycle.isOnline) {
        throw Object.assign(
            new Error(`Node ${nodeIdStr} is online. Use standard Remove Fabric instead.`),
            { statusCode: 409 }
        );
    }

    // Removes the peer locally from the controller without contacting the device
    await targetPeer.delete();

    return { nodeId: targetNodeId.toString() };
}

export function startWebServer(serverNode: ServerNode, port: number = 3000) {
    const app = express();
    app.use(express.json());


    // Serves public/index.html at "/" (adjust "./public" if this file is inside src/)
    app.use(express.static(path.join(__dirname, "./public")));

    // GET Endpoint: Lists all commissioned peers and their online status
    app.get("/api/devices", (req, res) => {
        try {
            const devices = [];
            for (const peer of serverNode.peers) {
                const nodeId = peer.state.commissioning.peerAddress?.nodeId;
                if (nodeId === undefined) continue;

                const basicInfo = peer.maybeStateOf(BasicInformationClient);

                devices.push({
                    id: peer.id,
                    nodeId: nodeId.toString(),
                    nodeIdHex: nodeId.toString(16),
                    online: Boolean(peer.lifecycle.isOnline),
                    nodeLabel: basicInfo?.nodeLabel || null,
                    productName: basicInfo?.productName || null,
                    vendorName: basicInfo?.vendorName || null
                });
            }
            res.json({ devices });
        } catch (error: any) {
            console.error("Failed to list commissioned devices:", error);
            res.status(500).json({ error: "Failed to list devices", details: error.message });
        }
    });

    // DELETE Endpoint: Removes fabric from an online node (decommissions it)
    app.delete("/api/devices/:nodeId", async (req, res) => {
        const { nodeId } = req.params;
        try {
            console.log(`Starting decommissioning for node ${nodeId}...`);
            const result = await decommissionSensor(serverNode, nodeId);
            console.log(`Successfully decommissioned node ${result.nodeId}`);
            res.json({ success: true, nodeId: result.nodeId });
        } catch (error: any) {
            console.error(`Decommissioning failed for node ${nodeId}:`, error);
            const statusCode = error.statusCode || 500;
            res.status(statusCode).json({ error: "Decommissioning failed", details: error.message });
        }
    });

    // DELETE Endpoint: Force-deletes an offline/reset node from the local fabric
    app.delete("/api/devices/:nodeId/force", async (req, res) => {
        const { nodeId } = req.params;
        try {
            console.log(`Force deleting offline node ${nodeId} from fabric...`);
            const result = await deleteDeviceFromFabric(serverNode, nodeId);
            console.log(`Successfully force-deleted node ${result.nodeId}`);
            res.json({ success: true, nodeId: result.nodeId });
        } catch (error: any) {
            console.error(`Force delete failed for node ${nodeId}:`, error);
            const statusCode = error.statusCode || 500;
            res.status(statusCode).json({ error: "Force delete failed", details: error.message });
        }
    });

    // POST Endpoint: Accepts JSON payload to trigger commissioning
    app.post("/api/commission", async (req, res) => {
        const { pairingCode, building, room, detail, lat, lon } = req.body;

        if (!pairingCode) {
            return res.status(400).json({ error: "pairingCode is required." });
        }

        try {
            console.log(`Starting commissioning for ${room} (${building})...`);

            const pairingData = ManualPairingCodeCodec.decode(pairingCode);

            const {peer, nodeUUID, fabricUUID } = await commissionSensor(
                serverNode,
                pairingData.passcode,
                pairingData.shortDiscriminator
            );

            publishCommissionedEndpoints(peer);

            const basicInfo = peer.maybeStateOf(BasicInformationClient);
            const deviceName = basicInfo?.nodeLabel || basicInfo?.productName || "Unknown Device";

            const deviceUuid = `${fabricUUID.toString(16)}-${nodeUUID?.toString(16)}`;

            console.log(`Paired Device UUID: ${deviceUuid}`);

            // TODO: Execute PostgreSQL insertion function here
            const payload: Record<string, any> = {
                device_id: deviceUuid,
                fabric_uuid: fabricUUID?.toString(),
                node_uuid: nodeUUID?.toString(),
                building_name: building,
                room_name: room,
                location_detail: detail,
                device_name: deviceName,
                gps_lat: lat,
                gps_lon: lon,
                last_updated: unixTimestamp(new Date())
            };
            console.log("Metadata to insert:", payload);

            await publishToTopic("devices/metadata", payload).catch(err => {
                console.error("Failed to publish metadata to MQTT:", err);
            });

            res.json({ success: true, nodeId: nodeUUID?.toString(), fabricId: fabricUUID?.toString() });

        } catch (error: any) {
            console.error("Commissioning failed:", error);
            res.status(500).json({ error: "Commissioning failed", details: error.message });
        }
    });

    app.listen(port, "0.0.0.0", () => {
        console.log(`HTTP API and Frontend listening on http://0.0.0.0:${port}`);
    });
}