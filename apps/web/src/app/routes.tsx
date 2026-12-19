import type { RouteObject } from "react-router";
import { LoginPage } from "../features/auth/LoginPage";
import { RedirectIfAuthenticated, RequireAuth } from "../features/auth/RouteGuards";
import { SignupPage } from "../features/auth/SignupPage";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { AppShell } from "./AppShell";
import { NotFoundPage } from "./NotFoundPage";

export const routes: RouteObject[] = [
  {
    element: <RedirectIfAuthenticated />,
    children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/signup", element: <SignupPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [{ element: <AppShell />, children: [{ path: "/", element: <DashboardPage /> }] }],
  },
  { path: "*", element: <NotFoundPage /> },
];
