import type { RouteObject } from "react-router";
import { AskPage } from "../features/ask/AskPage";
import { LoginPage } from "../features/auth/LoginPage";
import { RedirectIfAuthenticated, RequireAuth } from "../features/auth/RouteGuards";
import { SignupPage } from "../features/auth/SignupPage";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { CollectionsPage } from "../features/collections/CollectionsPage";
import { AddPage } from "../features/library/AddPage";
import { DocumentPage } from "../features/library/DocumentPage";
import { LibraryPage } from "../features/library/LibraryPage";
import { SearchPage } from "../features/search/SearchPage";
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
    children: [
      {
        element: <AppShell />,
        children: [
          { path: "/", element: <DashboardPage /> },
          { path: "/library", element: <LibraryPage /> },
          { path: "/library/add", element: <AddPage /> },
          { path: "/library/:id", element: <DocumentPage /> },
          { path: "/collections", element: <CollectionsPage /> },
          { path: "/search", element: <SearchPage /> },
          { path: "/ask", element: <AskPage /> },
          { path: "/ask/:id", element: <AskPage /> },
        ],
      },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
];
