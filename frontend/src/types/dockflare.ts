export interface ContainerEntry {
  container_id: string;
  name: string;
  service: string | null;
  image: string;
  status: string;
  ports: number[];
  networks: string[];
  is_cloudflared: boolean;
  hostname: string | null;
  target_service_url: string | null;
  tunnel_name: string | null;
  tunnel_id: string | null;
  host_id?: string | null;
  machine_key?: string | null;
  origin_ip?: string | null;
  arch?: string | null;
  is_local_host?: boolean;
  agent_connected?: boolean;
}

export interface ProjectTunnel {
  tunnel_id: string;
  name: string;
  status: string;
  connections: number;
  machine: string;
  machine_key?: string;
  host_label?: string | null;
  origin_ip?: string | null;
  arch?: string | null;
  route_count: number;
}

export interface Project {
  project: string;
  host_id?: string | null;
  machine_key?: string | null;
  origin_ip?: string | null;
  arch?: string | null;
  is_local_host?: boolean;
  agent_connected?: boolean;
  networks: string[];
  containers: ContainerEntry[];
  tunnel: ProjectTunnel | null;
}

export interface TunnelRoute {
  hostname: string;
  service: string;
  path: string | null;
}

export interface TunnelSidecar {
  name: string;
  project: string | null;
  networks: string[];
  status: string;
  host_id?: string | null;
}

export interface TunnelInfo {
  tunnel_id: string;
  name: string;
  status: string;
  connections: number;
  is_local: boolean;
  has_local_sidecar?: boolean;
  agent_connected?: boolean;
  host_id?: string | null;
  machine: string;
  machine_key?: string;
  host_label?: string | null;
  origin_ip: string | null;
  arch?: string | null;
  routes: TunnelRoute[];
  sidecar: TunnelSidecar | null;
}

export interface ConnectedAgentInfo {
  host_id: string;
  public_ip: string | null;
  arch: string;
  hostname: string | null;
  agent_version: string;
  connected_at: string;
  last_seen: string;
  inventory_updated_at: string | null;
  container_count: number;
  project_count: number;
  machine_key?: string;
}

export interface DashboardResponse {
  projects: Project[];
  standalone: ContainerEntry[];
  tunnels: TunnelInfo[];
  agents?: ConnectedAgentInfo[];
  agent_auth_enabled?: boolean;
  has_local_docker?: boolean;
  machines: Record<string, number>;
  local_ip: string | null;
  local_arch?: string | null;
  local_host_id?: string | null;
  local_machine_key?: string | null;
  total_tunnels: number;
  total_projects: number;
}

export interface ZonesResponse {
  zones: { zone_id: string; zone_name: string; status: string; plan: string }[];
  total: number;
}

export interface ExportedConfig {
  version: number;
  tunnel_name: string;
  tunnel_id: string;
  exported_at: string;
  ingress: Record<string, unknown>[];
}

export interface CreatedTunnel {
  tunnel_id: string;
  name: string;
  host_id?: string | null;
}

export interface DraftTunnel {
  tunnel_id: string;
  name: string;
  project: string;
  machine_key?: string | null;
  status: string;
  connections: number;
  machine: string;
  routes: TunnelRoute[];
}

export interface EditableRoute {
  hostname: string;
  service: string;
  path: string;
}

export type Theme = "light" | "dark";
