import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import { RootLayout } from "@/components/RootLayout";
import { DeviceDetailPage } from "@/pages/DeviceDetailPage";
import { DevicesPage } from "@/pages/DevicesPage";
import {
  LegacyProjectPage,
  LegacyTunnelPage,
  ProjectDetailPage,
} from "@/pages/ProjectDetailPage";
import { ZonesView } from "@/pages/ZonesView";

const rootRoute = createRootRoute({
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: DevicesPage,
});

const deviceDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/devices/$deviceId",
  component: DeviceDetailPage,
});

const deviceProjectDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/devices/$deviceId/projects/$projectId",
  component: ProjectDetailPage,
});

const legacyProjectDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects/$projectName",
  component: LegacyProjectPage,
});

const legacyTunnelDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tunnels/$tunnelId",
  component: LegacyTunnelPage,
});

const zonesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/zones",
  component: ZonesView,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  deviceDetailRoute,
  deviceProjectDetailRoute,
  legacyProjectDetailRoute,
  legacyTunnelDetailRoute,
  zonesRoute,
]);

export const createAppRouter = (history?: RouterHistory) =>
  createRouter({
    routeTree,
    history: history ?? createBrowserHistory(),
  });

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
