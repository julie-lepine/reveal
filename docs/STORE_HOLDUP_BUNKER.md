# Hold Up + Bunker — textes stores et RevenueCat (brouillons)

À coller **à la prochaine version** (rien n'a été modifié dans les consoles).
Prix inchangé : Maître de soirée **7,99 €** (upgrades 5,00 € / 3,00 €).

## IAP Maître de soirée (`reveal_host` et upgrades)

**Nom affiché** : Maître de soirée

**Description courte (Play, 80 car. max)** :
> 14 joueurs, Hold Up et Bunker, Signature et zéro pub. À vie.

**Description (App Store, 45 car. max)** :
> 14 joueurs, 2 jeux en plus, sans pub

**Description longue (Play / ASC, fiche IAP)** :
> Deviens le maître de la soirée, à vie :
> - 2 jeux en plus : Hold Up et Bunker. Tu les lances, tes invités jouent gratuitement.
> - 14 joueurs dans ton salon (toi + 13).
> - Tout Signature : couleur, cadre, emojis extra, photo, carnet perso.
> - Plus de pub, sur tous tes appareils.
> Achat unique lié à ton compte REVEAL, pas un abonnement.

Upgrades (`reveal_host_upgrade_adfree` 5,00 €, `reveal_host_upgrade_profile` 3,00 €) : même texte, avec en tête « Tu as déjà Sans pub » / « Tu as déjà Signature ».

## RevenueCat

- **Entitlement `host`** — description : « Maître de soirée : lobby 14 joueurs, jeux Hold Up et Bunker, Signature + Sans pub inclus ».
- **Offering / package** : aucun changement de produit ni de prix. Si un paywall RevenueCat affiche une liste d'avantages, ajouter en premier : « 2 jeux en plus : Hold Up et Bunker ».

## Fiche de l'appli (Play + App Store)

**Ce qui change (notes de version)** :
> Nouveau : Hold Up et Bunker !
> 💣 Hold Up : garde le doigt posé, le compteur grimpe… lâche avant que la bombe explose.
> 🛡️ Bunker : planque-toi, vise une case, survis jusqu'au bout. Les éliminés reviennent en fantômes.
> Ces 2 jeux sont inclus dans Maître de soirée : seul l'hôte a besoin du pack, tes invités jouent gratuitement.

**Description longue — paragraphe à ajouter** (après la liste des jeux) :
> Avec Maître de soirée, deux jeux en plus :
> 💣 Hold Up — Tout le monde garde le doigt posé. Le compteur grimpe, une bombe explose au hasard entre 1 et 30 points. Lâche à temps pour encaisser… ou saute avec.
> 🛡️ Bunker — Choisis en secret ta planque et ta cible. Révélation en trois temps. Les éliminés reviennent en fantômes et continuent de viser.
> Seul l'hôte a besoin du pack : les invités jouent gratuitement.

**Remplacer « 12 jeux » par « 14 jeux »** dans la description courte / sous-titre s'ils le mentionnent, et dans les visuels (`tmp/store-visuals/html/01-jeux-*.html`, `search-apple.html` : « 12 jeux déjà disponibles »).

## Vérifications avant de coller

- [ ] Apple : nouvel avantage IAP = nouvelle version ASC (ne pas modifier une version déjà en review).
- [ ] Mentions « gratuit » de la fiche : 12 jeux gratuits, 2 inclus dans Maître de soirée (ne pas écrire « 14 jeux gratuits »).
