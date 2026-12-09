/**
 * Côté téléphone : autorisation, abonnement et envoi d'essai.
 * Tout échoue en douceur quand le téléphone ou le navigateur ne sait pas
 * faire : l'assistant reste visible dans l'application, sans notification.
 */
import { appel } from "./donnees.js";

const possible = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const base64VersOctets = (base64) => {
  const comble = "=".repeat((4 - (base64.length % 4)) % 4);
  const brut = atob((base64 + comble).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...brut].map((c) => c.charCodeAt(0)));
};

export async function enregistrerServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js");
  } catch {
    return null;
  }
}

/** « impossible », « refuse », « actif » ou « inactif ». */
export async function etatNotifications() {
  if (!possible()) return "impossible";
  if (Notification.permission === "denied") return "refuse";
  const sw = await navigator.serviceWorker.getRegistration();
  const abo = sw && (await sw.pushManager.getSubscription());
  return abo ? "actif" : "inactif";
}

export async function activerNotifications() {
  if (!possible()) throw new Error("Ce téléphone ne sait pas recevoir de notifications. Sur iPhone, ajoutez d’abord l’application à l’écran d’accueil.");

  const { cle, actif } = await appel("/api/push/cle");
  if (!actif || !cle) throw new Error("Les notifications ne sont pas configurées sur le serveur.");

  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Vous avez refusé les notifications. Vous pouvez changer d’avis dans les réglages du téléphone.");

  const sw = (await navigator.serviceWorker.getRegistration()) || (await enregistrerServiceWorker());
  if (!sw) throw new Error("Impossible de démarrer le service de notifications.");
  await navigator.serviceWorker.ready;

  const abonnement =
    (await sw.pushManager.getSubscription()) ||
    (await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64VersOctets(cle) }));

  await appel("/api/push/abonnement", {
    method: "POST",
    body: JSON.stringify({
      abonnement: abonnement.toJSON(),
      appareil: (navigator.userAgentData?.platform || navigator.platform || "").slice(0, 60),
    }),
  });
  return true;
}

export async function desactiverNotifications() {
  const sw = await navigator.serviceWorker.getRegistration();
  const abo = sw && (await sw.pushManager.getSubscription());
  if (abo) {
    await appel("/api/push/abonnement", { method: "DELETE", body: JSON.stringify({ endpoint: abo.endpoint }) }).catch(() => {});
    await abo.unsubscribe().catch(() => {});
  }
  return true;
}
