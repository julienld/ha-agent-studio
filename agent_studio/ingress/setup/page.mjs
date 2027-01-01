import { inspect, restart, SLUG } from "./setup.mjs";

const el = id => document.getElementById(id);
const prefix = location.pathname.split("/_ingress/setup/")[0];
const fr = navigator.language.startsWith("fr");
const t = (en, french) => fr ? french : en;
const labels = {
  title: ["Connect HA-MCP", "Connecter HA-MCP"],
  intro: ["Use your current Home Assistant admin session to find the local server. No administrator token is given to T3.",
    "Utilise ta session d’administration Home Assistant pour trouver le serveur local. T3 ne reçoit aucun jeton administrateur."],
  discover: ["Find HA-MCP", "Détecter HA-MCP"],
  apply: ["Connect read-only", "Connecter en lecture seule"],
  restart: ["Restart Agent Studio", "Redémarrer Agent Studio"],
  open: ["Open T3", "Ouvrir T3"],
  note: ["Workspace admins share this connection. Provider accounts are configured separately in T3.",
    "Les administrateurs de cet espace partagent la connexion. La connexion au fournisseur se fait séparément dans T3."],
};
const states = {
  idle: [["Ready to check", "Prêt pour la détection"],
    ["The assistant opens and closes the HA-MCP options form without changing it. Nothing is saved until you confirm.",
      "L’assistant ouvre le formulaire de HA-MCP puis le referme sans le modifier. Tu confirmes avant tout enregistrement."]],
  busy: [["Checking…", "Vérification en cours…"], ["Keep this page open.", "Garde cette page ouverte."]],
  ready: [["Local HA-MCP server found", "Serveur HA-MCP local détecté"],
    ["Save the private address in Agent Studio’s options, with read-only mode enabled? Backups of the app may contain this address.",
      "Enregistrer l’adresse privée dans les options d’Agent Studio et activer la lecture seule ? Les sauvegardes de l’app peuvent contenir cette adresse."]],
  connected: [["Read-only connection already configured", "Connexion en lecture seule déjà configurée"],
    ["The address matches the server. No changes were made. In T3, select the Home Assistant project under Settings → Tools.",
      "L’adresse correspond au serveur. Aucun changement. Dans T3, choisis le projet Home Assistant sous Settings → Tools."]],
  saved: [["Settings saved and verified", "Réglages enregistrés et vérifiés"],
    ["Restart only Agent Studio to apply the change. This interrupts its active sessions. Home Assistant will stay online.",
      "Redémarre seulement Agent Studio pour appliquer le changement. Ses sessions en cours seront interrompues. Home Assistant restera en ligne."]],
  restarting: [["Restart requested", "Redémarrage demandé"],
    ["Wait a moment, then reopen Agent Studio from Home Assistant.", "Patiente un moment, puis rouvre Agent Studio depuis Home Assistant."]],
  restarted: [["Agent Studio restarted", "Agent Studio a redémarré"],
    ["Open T3 and select the Home Assistant project.", "Ouvre T3 et choisis le projet Home Assistant."]],
};
const errors = {
  admin: ["Open this page from the app in Home Assistant as an administrator.", "Ouvre cette page dans l’app Home Assistant avec un compte administrateur."],
  app: ["Could not verify this protected app and its Ingress session.", "Impossible de confirmer l’app protégée et sa session Ingress."],
  repository: ["Unexpected app repository. Check the install source.", "Dépôt de l’app non reconnu. Vérifie la source de l’installation."],
  server: ["Set up and start HA-MCP Server in Devices & services first.", "Configure puis démarre HA-MCP Server dans Appareils et services."],
  form: ["Cannot read the HA-MCP options form.", "Impossible de lire le formulaire de HA-MCP."],
  cleanup: ["Could not confirm the options form closed. No app settings saved.", "Fermeture du formulaire non confirmée. Aucun réglage enregistré."],
  no_direct: ["No direct address. Check HA-MCP’s local network setting. Network access was not changed.", "Aucune adresse directe. Vérifie le réglage de réseau local dans HA-MCP. L’accès réseau n’a pas été modifié."],
  unsupported: ["This address format is unsupported. Check the manual setup guide.", "Format d’adresse incompatible. Consulte le guide de configuration manuelle."],
  ambiguous: ["Multiple endpoints found. Choose the correct one manually.", "Plusieurs adresses distinctes détectées. Choisis la bonne manuellement."],
  conflict: ["An existing address differs. It has been preserved. Check the app options before changing it.", "Une adresse différente est déjà configurée. Elle a été conservée. Vérifie les options de l’app avant de la modifier."],
  expired: ["Confirmation expired. Run detection again.", "Confirmation expirée. Relance la détection."],
  changed: ["Settings changed. Check them before trying again.", "Les réglages ont changé. Vérifie-les avant de réessayer."],
  invalid: ["Home Assistant could not validate the settings.", "Home Assistant n’a pas pu valider les réglages."],
  save: ["Save not confirmed. Check the app options before proceeding.", "Enregistrement non confirmé. Vérifie les options de l’app avant de poursuivre."],
  restart: ["Restart not confirmed. Check the app status in Home Assistant.", "Redémarrage non confirmé. Vérifie l’état de l’app dans Home Assistant."],
};
function session() {
  try {
    const outer = window.parent;
    if (outer !== window && outer === window.top && outer.location.origin === location.origin &&
        ["/app/" + SLUG, "/" + SLUG].includes(outer.location.pathname.replace(/\/$/, ""))) {
      const hass = outer.document.querySelector("home-assistant")?.hass;
      if (hass?.user?.is_admin && hass.callWS && hass.callApi) return hass;
    }
  } catch { /* no same-origin Home Assistant frame */ }
  throw new Error("admin");
}
function render(state, reason) {
  const fail = state === "error";
  const [title, detail] = fail ? [["Setup paused", "Configuration en pause"],
    Object.hasOwn(errors, reason) ? errors[reason] : errors.app] : states[state];
  el("status").textContent = t(...title);
  el("detail").textContent = t(...detail);
  el("status").dataset.state = state;
  el("discover").hidden = !["idle","error"].includes(state);
  el("apply").hidden = state !== "ready";
  el("restart").hidden = state !== "saved";
  el("open").hidden = ["busy","restarting"].includes(state);
  el("open").classList.toggle("primary", ["connected","restarted"].includes(state));
}

let plan, expiry;
function forget() {
  clearTimeout(expiry);
  plan = null;
}
function bind(id, fn) {
  el(id).addEventListener("click", async event => {
    if (!event.isTrusted || el(id).hidden) return;
    render(id === "restart" ? "restarting" : "busy");
    try { await fn(session()); }
    catch (error) { forget(); render("error", error?.message); }
  });
}
document.documentElement.lang = fr ? "fr-CA" : "en";
for (const [key, value] of Object.entries(labels)) el(key).textContent = t(...value);
bind("discover", async hass => {
  forget();
  const found = await inspect(hass, prefix);
  if (found.connected) return render("connected");
  plan = found;
  expiry = setTimeout(() => { forget(); render("error", "expired"); }, 120000);
  render("ready");
});
bind("apply", async () => {
  const pending = plan;
  forget();
  if (!pending) throw new Error("expired");
  await pending.apply();
  render("saved");
});
bind("restart", async hass => {
  await restart(hass, prefix);
  render("restarted");
});
window.addEventListener("pagehide", forget);
try { session(); render("idle"); } catch { render("error", "admin"); }
