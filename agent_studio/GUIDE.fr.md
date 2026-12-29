# Agent Studio pour Home Assistant OS

Ce prototype indépendant ouvre T3 Code dans la barre latérale. Il fonctionne sans ordinateur allumé. Les agents peuvent utiliser le serveur HA-MCP que tu as déjà installé. Le projet est indépendant de T3 Tools, de Home Assistant et de HA-MCP.

## Premier essai

1. Sur une instance d’essai de **Home Assistant OS**, utilise un compte administrateur. Il faut Core 2026.12.1 ou plus récent, Supervisor 2026.11 ou plus récent et un processeur AMD64 ou ARM64. [Ouvre la fiche Agent Studio](https://my.home-assistant.io/redirect/supervisor_app/?app=7b22c00b_agent_studio&repository_url=https%3A%2F%2Fgithub.com%2Fjulienld%2Fha-agent-studio), accepte l’ajout du dépôt et installe l’app. L’installation construit l’image sur ton appareil. Prévois quelques minutes et de l’espace libre.
2. Dans **Paramètres → Appareils et services → HA-MCP Server → Configurer**, copie l’adresse qui porte la mention « accès direct ». Il faut le serveur HA-MCP et un accès au réseau local. Activer cet accès ouvre un port sur ton réseau. Fais-le seulement si ce réseau est de confiance. Tu peux aussi laisser le champ vide pour essayer T3 seul.
3. Dans **Agent Studio → Configuration**, colle l’adresse, laisse **Accès en lecture seule** activé, enregistre et démarre. Garde le mode protection. L’adresse est un mot de passe. Ne la colle jamais dans un message, un fil T3 ou un rapport de problème.
4. Ouvre l’interface Web. Dans **Settings → Providers**, choisis l’environnement local et installe un agent. Pour Codex CLI, suis le lien et entre le code chez OpenAI. Il peut être nécessaire d’autoriser la connexion par code dans ChatGPT. Pour Claude Code ou Antigravity, suis les instructions du fournisseur et rapporte le code temporaire dans le champ de connexion de T3.
5. Dans **Settings → Tools**, choisis le projet **Home Assistant**. L’adresse du serveur `ha-mcp` doit être `http://127.0.0.1:9586/mcp`. C’est le relais interne. Ouvre un nouveau fil dans ce projet et demande « Utilise HA-MCP pour me dire la température du salon et le nom du capteur. » Compare la réponse à la valeur dans Home Assistant.

## À savoir

- Le prototype attend une adresse HTTP locale générée par HA-MCP du type `http://<ip-privée>:9584/private_<secret>`. Le port peut différer. Le relais accepte aussi un hôte IPv6 local unique, `homeassistant` ou `homeassistant.local`. Un nom local doit pouvoir être résolu dans le conteneur. Les URL de webhook, les chemins personnalisés, les adresses publiques, HTTPS et OAuth vers HA-MCP ne sont pas pris en charge.
- Le relais garde le secret hors des réglages de T3. Il reste dans les options de l’app et peut se trouver dans les sauvegardes. Le trafic HTTP sur le réseau local est en clair. Les administrateurs qui utilisent le panneau partagent les comptes des fournisseurs, les conversations et la possibilité d’exécuter des commandes dans le conteneur. Des données peuvent être transmises au fournisseur choisi.
- La lecture seule utilise le chemin `/readonly` de HA-MCP. Elle concerne cette connexion. Les commandes et les autres connexions de l’agent gardent leurs propres droits. Si tu décoches la case, les outils peuvent modifier la maison avec les autorisations du serveur. Une adresse qui se termine déjà par `/readonly` conserve cette limite.
- Redémarre l’app après chaque changement. Pour débrancher le relais, vide l’adresse et redémarre. Les réglages manuels sont conservés. Si une adresse a été divulguée, renouvelle-la dans HA-MCP et remplace-la dans chaque client concerné.
- Les données de T3, le projet et les comptes restent dans le volume privé de l’app lors des mises à jour. Sauvegarde-le avant une mise à jour et protège la sauvegarde. Pour retirer l’app, déconnecte les fournisseurs avant la désinstallation.
