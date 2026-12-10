import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import { RootLayout } from "@/components/RootLayout";
import { OverviewPage } from "@/pages/OverviewPage";
import { ProjectDetailPage } from "@/pages/ProjectDetailPage";
import { TunnelDetailPage } from "@/pages/TunnelDetailPage";
import { ZonesView } from "@/pages/ZonesView";

const rootRoute = createRootRoute({
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: OverviewPage,
});

const projectDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects/$projectName",
  component: ProjectDetailPage,
});

const tunnelDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tunnels/$tunnelId",
  component: TunnelDetailPage,
});

const zonesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/zones",
  component: ZonesView,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  projectDetailRoute,
  tunnelDetailRoute,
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
