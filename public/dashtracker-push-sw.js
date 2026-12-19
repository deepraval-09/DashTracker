// Dedicated Web Push service worker. No fetch interception or offline caching.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let tag = "dashtracker-reminder";
  try {
    const data = event.data?.json();
    if (typeof data?.tag === "string" && /^dt-[a-f0-9-]{36}$/.test(data.tag)) tag = data.tag;
  } catch { /* display a generic notification */ }
  event.waitUntil(self.registration.showNotification("DashTracker", {
    body: "You have a reminder due. Open DashTracker to view it.",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag,
    renotify: false,
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.focus();
    } else {
      await self.clients.openWindow("/");
    }
  })());
});
