/**
 * Service worker : c'est lui qui reçoit les notifications quand
 * l'application est fermée, et qui l'ouvre au bon endroit si on touche.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (evt) => {
  let d = { titre: "Services techniques", texte: "", aller: "#accueil" };
  try {
    d = { ...d, ...(evt.data ? evt.data.json() : {}) };
  } catch {
    d.texte = evt.data ? evt.data.text() : "";
  }
  evt.waitUntil(
    self.registration.showNotification(d.titre, {
      body: d.texte,
      icon: "/icone-192.png",
      badge: "/badge-96.png",
      tag: d.id || "assistant",
      renotify: d.urgence === "haute",
      requireInteraction: d.urgence === "haute",
      vibrate: d.urgence === "haute" ? [120, 60, 120] : [80],
      data: { aller: d.aller || "#accueil" },
      actions: [{ action: "ouvrir", title: "Voir" }],
    }),
  );
});

self.addEventListener("notificationclick", (evt) => {
  evt.notification.close();
  const cible = (evt.notification.data && evt.notification.data.aller) || "#accueil";
  evt.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((fenetres) => {
      for (const f of fenetres) {
        if ("focus" in f) {
          // L'application est déjà ouverte : elle se met à jour et va au bon endroit
          // (une nouvelle mission ouvre sa fiche).
          f.postMessage({ type: "aller", aller: cible });
          return f.focus();
        }
      }
      return self.clients.openWindow("/" + cible);
    }),
  );
});
