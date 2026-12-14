import { useMemo } from "react";
import { RouterProvider, type RouterHistory } from "@tanstack/react-router";
import { createAppRouter } from "@/router";

export const App = ({ history }: { history?: RouterHistory }) => {
  const router = useMemo(() => createAppRouter(history), [history]);
  return <RouterProvider router={router} />;
};
