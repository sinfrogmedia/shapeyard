# ---- 1. fetch pinned JS libraries (three.js + CSG) and the text fonts ----
FROM node:22-alpine AS deps
WORKDIR /build
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
# one latin .woff per text font (opentype.js turns them into 3D outlines in the browser)
RUN set -e; mkdir textfonts; cd node_modules/@fontsource; \
    for spec in fredoka:600 anton:400 bebas-neue:400 bungee:400 luckiest-guy:400 righteous:400 orbitron:700 \
                black-ops-one:400 allerta-stencil:400 stardos-stencil:400 roboto-slab:700 permanent-marker:400 \
                caveat:700 pacifico:400 lobster:400 press-start-2p:400; do \
      n=${spec%%:*}; w=${spec##*:}; cp "$n/files/$n-latin-$w-normal.woff" "/build/textfonts/$n.woff"; \
    done
# licence texts of everything bundled, served at /licenses/
RUN set -e; mkdir -p /build/licenses; cd node_modules; \
    for p in three three-mesh-bvh three-bvh-csg manifold-3d; do cp "$p/LICENSE" "/build/licenses/$p.txt"; done; \
    cp three/examples/fonts/LICENSE /build/licenses/three-typeface-fonts.txt 2>/dev/null || true; \
    for p in @fontsource/*; do f=$(ls "$p" | grep -iE '^(LICENSE|OFL)' | head -1); [ -n "$f" ] && cp "$p/$f" "/build/licenses/fontsource-${p#@fontsource/}.txt"; done; true

# ---- SolidCraft (CAD mode): the official prebuilt web app, pinned and checked against its SHA-256 ----
# MIT OR Apache-2.0; its name, logo and icons are under SolidCraft's brand licence (LICENSE-BRAND).
ARG SC_VERSION=0.53.0
ARG SC_SHA256=1b32b57474ad5e8daff52c4bae56f0624695e75ddf42bf2be449e5a41a112b9e
RUN set -e; cd /tmp; \
    wget -q "https://github.com/tangency-labs/solidcraft/releases/download/v${SC_VERSION}/solidcraft-web-${SC_VERSION}.zip" -O sc.zip; \
    echo "${SC_SHA256}  sc.zip" | sha256sum -c -; \
    unzip -q sc.zip; mv "solidcraft-web-${SC_VERSION}" /build/solidcraft; rm sc.zip; \
    for f in LICENSE-MIT LICENSE-APACHE NOTICE THIRD-PARTY-LICENSES.txt; do cp "/build/solidcraft/$f" "/build/licenses/solidcraft-${f%.txt}.txt"; done

# ---- 2. static site served by nginx (proxies /api to the accounts service) ----
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY app/ /usr/share/nginx/html/
# stamp this build into file addresses (main.js?v=…) so browsers and Cloudflare always load the new version
RUN BUILD=$(date +%s) && sed -i "s/__BUILD__/$BUILD/g" /usr/share/nginx/html/index.html /usr/share/nginx/html/*.js
COPY --from=deps /build/node_modules/three/build            /usr/share/nginx/html/vendor/three/build
COPY --from=deps /build/node_modules/three/examples/jsm     /usr/share/nginx/html/vendor/three/examples/jsm
COPY --from=deps /build/node_modules/three/examples/fonts   /usr/share/nginx/html/vendor/three/examples/fonts
COPY --from=deps /build/node_modules/three-mesh-bvh/build   /usr/share/nginx/html/vendor/three-mesh-bvh/build
COPY --from=deps /build/node_modules/three-bvh-csg/build    /usr/share/nginx/html/vendor/three-bvh-csg/build
COPY --from=deps /build/node_modules/manifold-3d/manifold.js   /usr/share/nginx/html/vendor/manifold/manifold.js
COPY --from=deps /build/node_modules/manifold-3d/manifold.wasm /usr/share/nginx/html/vendor/manifold/manifold.wasm
COPY --from=deps /build/node_modules/@fontsource/fredoka/files /usr/share/nginx/html/vendor/fonts
COPY --from=deps /build/textfonts                           /usr/share/nginx/html/vendor/textfonts
COPY --from=deps /build/solidcraft                          /usr/share/nginx/html/cad
COPY --from=deps /build/licenses                            /usr/share/nginx/html/licenses
COPY THIRD_PARTY_NOTICES.md                                 /usr/share/nginx/html/licenses/THIRD_PARTY_NOTICES.md
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1