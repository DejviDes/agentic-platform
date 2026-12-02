# Agentic Notch (macOS)

[English](../NOTCH.md) · **Slovenčina**

Malá natívna macOS appka na chvíle, keď Mesto nemáš na obrazovke. Sedí v lište a v páse okolo notchu: ukazuje, čo na teba čaká a ktorí agenti pracujú, a dovolí ti schváliť karty agentov (nástroje, plány, reštart servera, otázky s jednou voľbou, poznámky, nových zamestnancov, delegovanie) alebo poslať krátku odpoveď. Každé schválenie je podpísané na tvojom Macu a odomknuté cez Touch ID.

Iba pre macOS. Na Linuxe a Windowse je kategória **Nastavenia › Mac** (s riadkom Agentic Notch) skrytá a appku nepotrebuješ.

## Čo potrebuješ

- macOS 15 alebo novší na Apple silicon
- Swift 6 (Xcode alebo Command Line Tools: `xcode-select --install`)
- Mesto spustené na tomto Macu (`http://127.0.0.1:4747`)

## Zostavenie

```sh
cd native/notch
./build.sh          # zostaví native/notch/build/Agentic Notch.app
./build.sh --open   # zostaví a spustí
```

`Agentic Notch.app` si môžeš skopírovať do `/Applications`. Appka je podpísaná ad hoc. Ak chceš rovnaký podpis aj po ďalších zostaveniach (Keychain sa potom po každom builde znova nepýta), vytvor si v aplikácii Kľúčenka (Keychain Access) vlastný certifikát na podpisovanie kódu s menom **Agentic Notch Local** (Asistent certifikátov › Vytvoriť certifikát, typ Podpisovanie kódu), alebo nastav `NOTCH_SIGN_IDENTITY` na meno svojej identity.

## Spárovanie

1. V Meste otvor **Nastavenia › Mac › Agentic Notch** a klikni **Spárovať**. Ukáže sa 6-miestny kód, platí 5 minút.
2. Klikni na ikonu Agentic Notch v lište, zadaj kód a klikni **Spárovať**.
3. Prvé schválenie si vypýta Touch ID (alebo heslo Macu). Odomknutie platí, kým sa Mac nezamkne, alebo 30 minút bez použitia.

Kľúč zariadenia vzniká v Secure Enclave a Mac nikdy neopustí, server má iba jeho verejný kľúč (`data/notch.json`). Spárované appky sú pod riadkom v Nastaveniach, tam ich aj odoberieš.

## Používanie

- Pás okolo notchu ukazuje, koľko kariet čaká a koľko agentov beží. Prejdi myšou nad notch a otvorí sa prehľad, klikom na kartu rozhodneš.
- Predvolene je notch ticho, kým máš Mesto na obrazovke; zmeníš to v menu prepínačom **Vyskakovať aj pri otvorenom Meste**.
- **Domček namiesto notchu:** menu › Nastavenia › **Zobraziť: Notch / Domček / Oboje**. Domček sedí vpravo dole (aj na Macu bez notchu a na externom monitore): keď agenti pracujú, svietia mu okná, keď na teba čaká karta, stmavne a otvorí dvere, a keď konverzácia dobehne, poskočí. Nové karty vyskočia v bubline nad ním, prejdením myšou alebo klikom otvoríš prehľad. Pri prejdení myšou sa ukážu dve tlačidlá: zbaliť (bodka pri okraji) a zavrieť. Zavretý domček vrátiš z menu alebo z Mesta: Nastavenia › Mac › **Ukázať domček** (odkaz `agentic-notch://house`).
- **Ticho na 1 h** ho stíši. Pri zapnutom Focuse (na zistenie treba Úplný prístup k disku) alebo pri zdieľaní obrazovky v Zoome menu ukazuje iba počty.
- **Otvoriť v Meste** prenesie Mesto dopredu priamo na tú konverzáciu.
- Texty sa riadia jazykom Mesta (Nastavenia › Vzhľad › Language / Jazyk).

Chyby akcií sa zapisujú do `~/Library/Logs/AgenticNotch.log`.
