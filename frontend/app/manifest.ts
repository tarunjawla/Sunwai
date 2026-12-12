import type { MetadataRoute } from "next";

/** Lets people add Sunwai to their home screen with its own icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "सुनवाई · Sunwai",
    short_name: "सुनवाई",
    description: "बोलकर शिकायत दर्ज करें",
    lang: "hi",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f4f1",
    theme_color: "#f4f4f1",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
