import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TrueNASClient } from "./client.js";
import { redactSecrets } from "./redact.js";

export function registerResources(server: McpServer, client: TrueNASClient): void {
  // System overview resource
  server.resource(
    "system-info",
    "truenas://system/info",
    { description: "TrueNAS system information — version, hostname, uptime, hardware" },
    async () => {
      const info = await client.get("/system/info");
      return {
        contents: [
          {
            uri: "truenas://system/info",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(info), null, 2),
          },
        ],
      };
    }
  );

  // Pool overview resource
  server.resource(
    "pools",
    "truenas://storage/pools",
    { description: "All storage pools with status, capacity, and health" },
    async () => {
      const pools = await client.get("/pool");
      return {
        contents: [
          {
            uri: "truenas://storage/pools",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(pools), null, 2),
          },
        ],
      };
    }
  );

  // Dataset overview resource
  server.resource(
    "datasets",
    "truenas://storage/datasets",
    { description: "All datasets with properties, usage, and encryption status" },
    async () => {
      const datasets = await client.get("/pool/dataset");
      return {
        contents: [
          {
            uri: "truenas://storage/datasets",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(datasets), null, 2),
          },
        ],
      };
    }
  );

  // Services resource
  server.resource(
    "services",
    "truenas://services",
    { description: "All services with their running state and enabled-at-boot status" },
    async () => {
      const services = await client.get("/service");
      return {
        contents: [
          {
            uri: "truenas://services",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(services), null, 2),
          },
        ],
      };
    }
  );

  // Alerts resource
  server.resource(
    "alerts",
    "truenas://alerts",
    { description: "Current system alerts and warnings" },
    async () => {
      const alerts = await client.get("/alert/list");
      return {
        contents: [
          {
            uri: "truenas://alerts",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(alerts), null, 2),
          },
        ],
      };
    }
  );

  // Network overview resource
  server.resource(
    "network",
    "truenas://network/summary",
    { description: "Network configuration summary — interfaces, IPs, DNS, gateway" },
    async () => {
      const summary = await client.get("/network/general/summary");
      return {
        contents: [
          {
            uri: "truenas://network/summary",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(summary), null, 2),
          },
        ],
      };
    }
  );

  // Shares resource
  server.resource(
    "shares",
    "truenas://sharing",
    { description: "All configured shares — SMB, NFS, and iSCSI" },
    async () => {
      const [smb, nfs, iscsiTargets] = await Promise.all([
        client.get("/sharing/smb"),
        client.get("/sharing/nfs"),
        client.get("/iscsi/target"),
      ]);
      return {
        contents: [
          {
            uri: "truenas://sharing",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets({ smb, nfs, iscsi_targets: iscsiTargets }), null, 2),
          },
        ],
      };
    }
  );

  // VMs resource
  server.resource(
    "vms",
    "truenas://vms",
    { description: "All virtual machines with status" },
    async () => {
      const vms = await client.get("/vm");
      return {
        contents: [
          {
            uri: "truenas://vms",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(vms), null, 2),
          },
        ],
      };
    }
  );

  // Apps resource
  server.resource(
    "apps",
    "truenas://apps",
    { description: "All installed applications with status" },
    async () => {
      const apps = await client.get("/app");
      return {
        contents: [
          {
            uri: "truenas://apps",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(apps), null, 2),
          },
        ],
      };
    }
  );

  // Disks resource
  server.resource(
    "disks",
    "truenas://disks",
    { description: "All physical disks with model, serial, size, and pool assignment" },
    async () => {
      const disks = await client.get("/disk");
      return {
        contents: [
          {
            uri: "truenas://disks",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(disks), null, 2),
          },
        ],
      };
    }
  );

  // Boot environments resource
  server.resource(
    "boot-environments",
    "truenas://boot/environments",
    { description: "Boot environments with activation status" },
    async () => {
      const bootenvs = await client.get("/bootenv");
      return {
        contents: [
          {
            uri: "truenas://boot/environments",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(bootenvs), null, 2),
          },
        ],
      };
    }
  );

  // Update status resource
  server.resource(
    "update-status",
    "truenas://system/update",
    { description: "System update configuration and available updates" },
    async () => {
      const config = await client.get("/update");
      return {
        contents: [
          {
            uri: "truenas://system/update",
            mimeType: "application/json",
            text: JSON.stringify(redactSecrets(config), null, 2),
          },
        ],
      };
    }
  );
}
