# Fix flux de connexion — Guide de déploiement manuel

Deux correctifs indépendants au flux de connexion par magic link. Toutes
les commandes ci-dessous (SSH EC2, nginx) sont à exécuter manuellement —
rien n'a été exécuté automatiquement.

## 0. Résumé des changements

| Composant | Changement |
|---|---|
| Mobile (`app/(auth)/verify.tsx`) | Ajout d'un bouton "Demander un nouveau lien" sous le message d'erreur (token manquant ou expiré), qui ramène vers `app/(auth)/index.tsx` (`router.replace('/(auth)/')`) |
| `web-fallback/verify.html` | **Nouveau fichier statique** — page de secours servie par nginx sur `pilotage.akambi.com/verify` quand la requête n'est pas interceptée comme Universal Link (cas du navigateur in-app d'Outlook et consorts) |
| nginx (EC2) | **Nouvelle route** `/verify` servant `verify.html`. La config AASA existante n'est pas touchée. |

Aucun changement côté `discipline-auth` : le lien généré
(`https://pilotage.akambi.com/verify?token=...`) et la logique de
validation du token restent identiques.

## 1. Mobile

Changement JS pur (`app/(auth)/verify.tsx`), pas de module natif — un
reload Metro / republish OTA suffit, pas besoin de rebuild EAS :

```bash
cd mobile
expo start
```

## 2. Page de fallback web

### Contexte

Quand un lien magique (`https://pilotage.akambi.com/verify?token=...`)
est ouvert depuis le navigateur intégré de certaines apps mail (ex:
Outlook), iOS ne respecte pas toujours l'Universal Link — même sur un
appareil récent. La requête HTTP part alors réellement vers le serveur
nginx, qui renvoyait jusqu'ici un 404 brut. `web-fallback/verify.html`
remplace ce 404 par une page expliquant le problème, avec un bouton qui
déclenche le deep link direct `pilotage://verify?token=...` et un lien
copiable à ouvrir dans Safari.

Cette page est purement statique — elle lit `token` dans les paramètres
de l'URL en JS côté client, aucune logique serveur requise.

### Déploiement du fichier sur l'EC2

Le serveur nginx existant héberge déjà l'AASA pour `pilotage.akambi.com`.
Vérifier d'abord la racine (`root`) configurée pour ce `server_name` dans
la conf nginx existante (`grep -A5 "server_name pilotage.akambi.com" /etc/nginx/sites-available/*`) —
les commandes ci-dessous supposent `/var/www/pilotage`, à ajuster si la
racine réelle diffère :

```bash
# Depuis la racine du repo
scp web-fallback/verify.html user@pilotage.akambi.com:/var/www/pilotage/verify.html
```

### Configuration nginx — route `/verify`

Ajouter une `location` dédiée dans le bloc `server` existant de
`pilotage.akambi.com` (celui qui sert déjà l'AASA), **sans modifier** la
location `/.well-known/apple-app-site-association` :

```nginx
location = /verify {
    root /var/www/pilotage;
    try_files /verify.html =404;
}
```

`try_files` sert le fichier statique tout en laissant passer la query
string (`?token=...`) intacte, lue ensuite côté client par le JS de la
page.

Recharger nginx après modification :

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Cette route ne fait rien quand l'Universal Link fonctionne normalement
(iOS ouvre l'app avant même que la requête HTTP ne parte) — elle ne sert
que dans le cas où le navigateur in-app ne respecte pas l'Universal Link.

## 3. Vérification post-déploiement

- [ ] Depuis l'écran "Lien invalide" (token manquant ou expiré), le
      bouton "Demander un nouveau lien" ramène bien vers l'écran de
      saisie email (`app/(auth)/index.tsx`)
- [ ] `curl -I https://pilotage.akambi.com/verify?token=abc` renvoie
      `200` (et non plus un 404) avec le contenu de `verify.html`
- [ ] Ouvrir `https://pilotage.akambi.com/verify?token=abc` dans un
      navigateur desktop affiche la page avec le bon message et le lien
      copiable `https://pilotage.akambi.com/verify?token=abc`
- [ ] Sur iPhone, ouvrir un vrai lien magique depuis le navigateur
      intégré de l'app Outlook affiche cette page (au lieu du 404 nginx
      brut)
- [ ] Sur cette page, le bouton "Ouvrir dans l'app" déclenche bien
      `pilotage://verify?token=...` et ouvre l'app Pilotage quand elle
      est installée
- [ ] `GET /.well-known/apple-app-site-association` continue de
      répondre correctement (config AASA non affectée par l'ajout de la
      route `/verify`)
