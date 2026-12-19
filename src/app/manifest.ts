import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",

    name: "DashTracker - Personal Life OS",

    short_name: "DashTracker",

    description:
      "Your personal life operating system for managing tasks, habits, goals, projects, finances, notes, and daily productivity.",

    start_url: "/",

    scope: "/",

    display: "standalone",

    background_color: "#09090b",

    theme_color: "#09090b",

    lang: "en",

    categories: [
      "productivity",
      "lifestyle",
      "utilities",
    ],

    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}