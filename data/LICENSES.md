# Licences des dictionnaires

Les fichiers `words-*.txt` sont générés par `scripts/build-dictionaries.mjs` (commits sources figés dans le script) :
mots filtrés (lettres seulement, 2 à 30 caractères, minuscules, dédoublonnés), puis **classés par fréquence d'usage**
(mots courants d'abord, une ligne `#rare`, puis les autres par ordre alphabétique).

| Source | Rôle | Licence |
|---|---|---|
| [words/an-array-of-french-words](https://github.com/words/an-array-of-french-words) | liste des mots FR | MIT — Copyright (c) 2016 Zeke Sikelianos |
| [words/an-array-of-english-words](https://github.com/words/an-array-of-english-words) | liste des mots EN | MIT — Copyright (c) 2014 Zeke Sikelianos |
| [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords) (`content/2018`, OpenSubtitles) | classement par fréquence | contenu **CC BY-SA 4.0** — Hermit Dave |

`pictionary-fr.txt` (mots à dessiner, utilisés pour skribbl.io) vient de
[Naereen/Free-dictionnaries-for-Pictionnary](https://github.com/Naereen/Free-dictionnaries-for-Pictionnary)
(`dist/dictionnaire_pictionnary_francais.txt`) — **MIT** — Copyright (c) 2020 Lilian Besson (Naereen).

Les fichiers `words-fr.txt` et `words-en.txt` sont donc des **adaptations** distribuées sous
**CC BY-SA 4.0** (https://creativecommons.org/licenses/by-sa/4.0/), avec attribution aux sources ci-dessus.
Le reste du dépôt est sous licence MIT.
