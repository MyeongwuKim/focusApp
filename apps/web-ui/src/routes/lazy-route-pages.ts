import { lazy } from "react";

export const LazyLaterPage = lazy(() => import("../features/later/LaterPage"));

const loadSettingsPage = () => import("../pages/SettingsPage");
const loadMemoArchiveRoutePage = () => import("../pages/MemoArchiveRoutePage");

export const LazySettingsPage = lazy(() =>
  loadSettingsPage().then((module) => ({ default: module.SettingsPage }))
);

export const LazyMemoArchiveRoutePage = lazy(() =>
  loadMemoArchiveRoutePage().then((module) => ({
    default: module.MemoArchiveRoutePage,
  }))
);
