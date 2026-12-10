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
}

export interface ProjectTunnel {
  tunnel_id: string;
  name: string;
  status: string;
  connections: number;
  machine: string;
  route_count: number;
}

export interface Project {
  project: string;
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
}

export interface TunnelInfo {
  tunnel_id: string;
  name: string;
  status: string;
  connections: number;
  is_local: boolean;
  machine: string;
  origin_ip: string | null;
  routes: TunnelRoute[];
  sidecar: TunnelSidecar | null;
}

export interface DashboardResponse {
  projects: Project[];
  standalone: ContainerEntry[];
  tunnels: TunnelInfo[];
  machines: Record<string, number>;
  local_ip: string | null;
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
}

export interface DraftTunnel {
  tunnel_id: string;
  name: string;
  project: string;
  status: string;
  connections: number;
  machine: string;
  routes: TunnelRoute[];
}

export interface ContainersResponse {
  projects: Record<
    string,
    {
      compose_service: string | null;
      name: string;
      exposed_ports: number[];
      status: string;
      is_cloudflared: boolean;
    }[]
  >;
}

export interface EditableRoute {
  hostname: string;
  service: string;
  path: string;
}

export type Tab = "dashboard" | "zones";
export type Theme = "light" | "dark";
