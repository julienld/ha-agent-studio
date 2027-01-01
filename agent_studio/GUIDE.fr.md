# Agent Studio pour Home Assistant OS

Ce prototype indépendant ouvre T3 Code dans la barre latérale. Il fonctionne sans ordinateur allumé. Les agents peuvent utiliser le serveur HA-MCP que tu as déjà installé. Le projet est indépendant de T3 Tools, de Home Assistant et de HA-MCP.

## Premier essai

1. Sur une instance d’essai de **Home Assistant OS**, utilise un compte administrateur. Il faut Core 2026.12.1 ou plus récent, Supervisor 2026.11 ou plus récent et un processeur AMD64 ou ARM64. [Ouvre la fiche Agent Studio](https://my.home-assistant.io/redirect/supervisor_app/?app=7b22c00b_agent_studio&repository_url=https%3A%2F%2Fgithub.com%2Fjulienld%2Fha-agent-studio), accepte l’ajout du dépôt et installe l’app. Dès la version 0.1.1, Home Assistant télécharge directement l’image Docker préparée pour ton processeur. Si tu as déjà la version 0.1.0, cherche la mise à jour dans Home Assistant. Sauvegarde les données de l’app avant de l’appliquer.
2. Démarre Agent Studio puis ouvre l’interface Web depuis Home Assistant. Si l’adresse est vide, choisis **Détecter HA-MCP**. L’assistant utilise ta session administrateur pour ouvrir et refermer le formulaire de l’intégration. Il ne modifie ni HA-MCP ni l’accès réseau. Il faut que HA-MCP Server fonctionne déjà et soit accessible sur un réseau local de confiance.
3. Choisis **Connecter en lecture seule**, puis **Redémarrer Agent Studio** après avoir terminé tes travaux en cours. Rouvre l’app. Si une adresse différente est déjà enregistrée, l’assistant la conserve. Pour revérifier la configuration, ouvre la page de ton instance au chemin `/app/7b22c00b_agent_studio?setup=ha-mcp`. Tu peux aussi choisir **Ouvrir T3** sans connexion.
4. Ouvre l’interface Web. Dans **Settings → Providers**, choisis l’environnement local et installe un agent. Pour Codex CLI, suis le lien et entre le code chez OpenAI. Il peut être nécessaire d’autoriser la connexion par code dans ChatGPT. Pour Claude Code ou Antigravity, suis les instructions du fournisseur et rapporte le code temporaire dans le champ de connexion de T3.
5. Dans **Settings → Tools**, choisis le projet **Home Assistant**. L’adresse du serveur `ha-mcp` doit être `http://127.0.0.1:9586/mcp`. C’est le relais interne. Ouvre un nouveau fil dans ce projet et demande « Utilise HA-MCP pour me dire la température du salon et le nom du capteur. » Compare la réponse à la valeur dans Home Assistant.

## Configuration manuelle

Si le formulaire ou le navigateur est incompatible, ouvre **Paramètres → Appareils et services → HA-MCP Server → Configurer**, puis copie le lien « direct access » dans **Agent Studio → Configuration**. Garde le mode de protection et la lecture seule. Enregistre et redémarre l’app. L’adresse est un mot de passe. Ne la publie jamais.

## À savoir

- Le prototype attend une adresse HTTP locale générée par HA-MCP du type `http://<ip-privée>:9584/private_<secret>`. Le port peut différer. Le relais accepte aussi un hôte IPv6 local unique, `homeassistant` ou `homeassistant.local`. Un nom local doit pouvoir être résolu dans le conteneur. Les URL de webhook, les chemins personnalisés, les adresses publiques, HTTPS et OAuth vers HA-MCP ne sont pas pris en charge.
- Le relais garde le secret hors des réglages de T3. Il reste dans les options de l’app et peut se trouver dans les sauvegardes. Le trafic HTTP sur le réseau local est en clair. Les administrateurs qui utilisent le panneau partagent les comptes des fournisseurs, les conversations et la possibilité d’exécuter des commandes dans le conteneur. Des données peuvent être transmises au fournisseur choisi.
- La lecture seule utilise le chemin `/readonly` de HA-MCP. Elle concerne cette connexion. Les commandes et les autres connexions de l’agent gardent leurs propres droits. Si tu décoches la case, les outils peuvent modifier la maison avec les autorisations du serveur. Une adresse qui se termine déjà par `/readonly` conserve cette limite.
- Redémarre l’app après chaque changement. Pour débrancher le relais, vide l’adresse et redémarre. Les réglages manuels sont conservés. Si une adresse a été divulguée, renouvelle-la dans HA-MCP et remplace-la dans chaque client concerné.
- Les données de T3, le projet et les comptes restent dans le volume privé de l’app lors des mises à jour. Sauvegarde-le avant une mise à jour et protège la sauvegarde. Pour retirer l’app, déconnecte les fournisseurs avant la désinstallation.
