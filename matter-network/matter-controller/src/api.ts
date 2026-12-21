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
const POSTGREST_METADATA_URL = "https://api.iot-system.dynv6.net/device_metadata";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function getDefaultFabric(serverNode: ServerNode) {
    const fabricAuthority = await serverNode.env.load(FabricAuthority);
    return fabricAuthority.defaultFabric({ adminFabricLabel: "IEQ Pi Bridge" });
}

function buildDeviceUuid(fabricID: bigint, nodeID: bigint): string {
    return `${fabricID.toString(16)}-${nodeID.toString(16)}`;
}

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

    const fabric = await getDefaultFabric(serverNode);

    // 1. Compressed Fabric ID (8-byte Uint8Array -> 16-char hex string)
    const globalFabricId = fabric.config.globalId;
    const nodeId = peer.state.commissioning.peerAddress?.nodeId;

    return { peer, nodeID: nodeId, fabricID: globalFabricId };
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
    app.get("/api/devices", async (req, res) => {
        try {
            const fabric = await getDefaultFabric(serverNode);
            const fabricID = fabric.config.globalId;

            const devices = [];
            for (const peer of serverNode.peers) {
                const nodeId = peer.state.commissioning.peerAddress?.nodeId;
                if (nodeId === undefined) continue;

                const basicInfo = peer.maybeStateOf(BasicInformationClient);

                devices.push({
                    id: peer.id,
                    nodeId: nodeId.toString(),
                    nodeIdHex: nodeId.toString(16),
                    deviceId: buildDeviceUuid(fabricID, BigInt(nodeId)),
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

    // GET Endpoint: Fetches device metadata from PostgREST API by exact device_id
    app.get("/api/devices/:nodeId/metadata", async (req, res) => {
        const { nodeId } = req.params;
        let nodeID: bigint;
        try {
            nodeID = BigInt(nodeId);
        } catch {
            return res.status(400).json({ error: `Invalid Node ID: ${nodeId}` });
        }

        try {
            const fabric = await getDefaultFabric(serverNode);
            const fabricID = fabric.config.globalId;
            const deviceUuid = buildDeviceUuid(fabricID, nodeID);

            const queryUrl = `${POSTGREST_METADATA_URL}?device_id=eq.${encodeURIComponent(deviceUuid)}`;
            const response = await fetch(queryUrl, {
                headers: { Accept: "application/json" }
            });

            if (!response.ok) {
                const text = await response.text();
                return res.status(response.status).json({
                    error: "Failed to fetch device metadata from database",
                    details: text || response.statusText
                });
            }

            const rows = await response.json();
            const metadata = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;

            res.json({ deviceId: deviceUuid, metadata });
        } catch (error: any) {
            console.error(`Failed to fetch metadata for node ${nodeId}:`, error);
            res.status(500).json({ error: "Failed to fetch device metadata", details: error.message });
        }
    });

    // PUT Endpoint: Publishes updated device metadata to MQTT using the same format as commissioning
    app.put("/api/devices/:nodeId/metadata", async (req, res) => {
        const { nodeId } = req.params;
        let nodeID: bigint;
        try {
            nodeID = BigInt(nodeId);
        } catch {
            return res.status(400).json({ error: `Invalid Node ID: ${nodeId}` });
        }

        const {
            building_name,
            room_name,
            location_detail,
            device_name,
            gps_lat,
            gps_lon
        } = req.body;

        try {
            const fabric = await getDefaultFabric(serverNode);
            const fabricID = fabric.config.globalId;
            const deviceUuid = buildDeviceUuid(fabricID, nodeID);

            const parseCoord = (val: any): number | null => {
                if (val === null || val === undefined || val === "") return null;
                const parsed = Number(val);
                return Number.isNaN(parsed) ? null : parsed;
            };

            const payload: Record<string, any> = {
                device_id: deviceUuid,
                fabric_id: fabricID.toString(),
                node_id: nodeID.toString(),
                building_name: building_name ?? null,
                room_name: room_name ?? null,
                location_detail: location_detail ?? null,
                device_name: device_name ?? null,
                gps_lat: parseCoord(gps_lat),
                gps_lon: parseCoord(gps_lon),
                last_updated: unixTimestamp(new Date())
            };

            console.log("Publishing updated device metadata:", payload);
            await publishToTopic("devices/metadata", payload);

            res.json({ success: true, metadata: payload });
        } catch (error: any) {
            console.error(`Failed to publish updated metadata for node ${nodeId}:`, error);
            res.status(500).json({ error: "Failed to publish device metadata", details: error.message });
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

            const { peer, nodeID, fabricID } = await commissionSensor(
                serverNode,
                pairingData.passcode,
                pairingData.shortDiscriminator
            );

            publishCommissionedEndpoints(peer);

            const basicInfo = peer.maybeStateOf(BasicInformationClient);
            const deviceName = basicInfo?.nodeLabel || basicInfo?.productName || "Unknown Device";

            const deviceUuid = `${fabricID.toString(16)}-${nodeID?.toString(16)}`;

            console.log(`Paired Device UUID: ${deviceUuid}`);

            // TODO: Execute PostgreSQL insertion function here
            const payload: Record<string, any> = {
                device_id: deviceUuid,
                fabric_id: fabricID?.toString(),
                node_id: nodeID?.toString(),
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

            res.json({ success: true, nodeId: nodeID?.toString(), fabricId: fabricID?.toString() });

        } catch (error: any) {
            console.error("Commissioning failed:", error);
            res.status(500).json({ error: "Commissioning failed", details: error.message });
        }
    });

    app.listen(port, "127.0.0.1", () => {
        console.log(`HTTP API and Frontend listening on http://127.0.0.1:${port}`);
    });
}