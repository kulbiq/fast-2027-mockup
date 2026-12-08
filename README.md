# Cisza WRO - makieta aplikacji do filmu FAST 2027

Makieta PWA „Dźwiękowa Mapa Zielonego Wrocławia”.
Czysty HTML/CSS/JS, bez kroku budowania i bez backendu.
Wszystkie wartości dB są fikcyjne (`data.json`).

## Uruchomienie lokalnie

```sh
python3 -m http.server 8787
```

Potem otwórz http://localhost:8787 (najlepiej w trybie urządzenia mobilnego w DevTools).

## Publikacja

Wystarczy dowolny statyczny hosting po HTTPS (GitHub Pages, Vercel, Netlify).
Wszystkie ścieżki są względne, więc działa też w podkatalogu, np. `https://kulbiq.github.io/fast-2027-mockup/`.

Po każdej zmianie plików podbij `VERSION` w `sw.js`.
Inaczej telefon z zainstalowaną aplikacją zostanie przy starej wersji.
Nowa wersja pojawia się przy drugim uruchomieniu aplikacji.

## Na plan zdjęciowy

1. Otwórz adres w Safari na iPhonie, „Udostępnij” → „Do ekranu początkowego”.
2. Uruchom aplikację z ikony „Cisza WRO” przy dostępie do sieci.
3. W zakładce „O projekcie” poczekaj na napis „Tryb offline: gotowe”.
   Od tej chwili aplikacja i mapa działają bez internetu.
4. W „O projekcie” → „Godzina demo” ustaw stałą godzinę (np. 12:30), żeby każde ujęcie pokazywało to samo.
   W przeglądarce można też dodać do adresu `?h=12.5`.

Lokalizacja: przy starcie aplikacja pyta o zgodę na lokalizację; przycisk ze strzałką w prawym dolnym rogu przybliża mapę do Twojej pozycji.
Jeśli telefon jest we Wrocławiu, niebieska kropka pokazuje prawdziwą pozycję, a „Prowadź tutaj” wyznacza trasę pieszą online (FOSSGIS OSRM).
Bez internetu trasa jest linią prostą.
Poza Wrocławiem albo bez zgody aplikacja zostaje przy przykładowym punkcie na Starym Mieście i wtedy trasy działają też offline.

Ujęcie z filmu: stuknij Park Słowackiego na mapie.
Mapa przybliża park, z dołu wysuwa się karta „Teraz: cicho · 42 dB” (między 10:00 a 15:00), wykres dnia i przycisk „Prowadź tutaj”.

## Pliki

- `index.html`, `style.css`, `app.js` - aplikacja.
- `data.json` - trzy parki i Ogród Botaniczny (obrysy z OpenStreetMap), czujniki, krzywe dnia, punkty heatmapy, trasy piesze.
- `map/` - podkład Positron z OpenFreeMap (kafelki wektorowe, sprite'y, fonty) hostowany lokalnie, żeby działał offline.
  `map/files.json` to lista plików do cache'owania; po zmianie zawartości `map/` odtwórz ją poleceniem:
  `python3 -c "import os,json;json.dump(sorted(os.path.join(r,f) for r,_,fs in os.walk('map') for f in fs),open('map/files.json','w'))"`
- `sw.js` - service worker, `manifest.webmanifest` - manifest PWA, `icons/` - ikony.
- `vendor/` - Leaflet 1.9.4, MapLibre GL 5.24.1, @maplibre/maplibre-gl-leaflet 0.1.4.

Mapa: OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors.
