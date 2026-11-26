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
    for p in three three-mesh-bvh three-bvh-csg; do cp "$p/LICENSE" "/build/licenses/$p.txt"; done; \
    cp three/examples/fonts/LICENSE /build/licenses/three-typeface-fonts.txt 2>/dev/null || true; \
    for p in @fontsource/*; do f=$(ls "$p" | grep -iE '^(LICENSE|OFL)' | head -1); [ -n "$f" ] && cp "$p/$f" "/build/licenses/fontsource-${p#@fontsource/}.txt"; done; true

# ---- 2. static site served by nginx (proxies /api to the accounts service) ----
FROM nginx:1.27-alpine
# nginx.conf is a template: SY_ACCESS_LOG / SY_ERROR_LEVEL are filled in when the container starts
COPY nginx.conf /etc/nginx/templates/default.conf.template
RUN rm -f /etc/nginx/conf.d/default.conf
ENV SY_ACCESS_LOG="/var/log/nginx/access.log main" SY_ERROR_LEVEL=warn
COPY app/ /usr/share/nginx/html/
# stamp this build into file addresses (main.js?v=…) so browsers and Cloudflare always load the new version
RUN BUILD=$(date +%s) && sed -i "s/__BUILD__/$BUILD/g" /usr/share/nginx/html/index.html /usr/share/nginx/html/main.js
COPY --from=deps /build/node_modules/three/build            /usr/share/nginx/html/vendor/three/build
COPY --from=deps /build/node_modules/three/examples/jsm     /usr/share/nginx/html/vendor/three/examples/jsm
COPY --from=deps /build/node_modules/three/examples/fonts   /usr/share/nginx/html/vendor/three/examples/fonts
COPY --from=deps /build/node_modules/three-mesh-bvh/build   /usr/share/nginx/html/vendor/three-mesh-bvh/build
COPY --from=deps /build/node_modules/three-bvh-csg/build    /usr/share/nginx/html/vendor/three-bvh-csg/build
COPY --from=deps /build/node_modules/@fontsource/fredoka/files /usr/share/nginx/html/vendor/fonts
COPY --from=deps /build/textfonts                           /usr/share/nginx/html/vendor/textfonts
COPY --from=deps /build/licenses                            /usr/share/nginx/html/licenses
COPY THIRD_PARTY_NOTICES.md                                 /usr/share/nginx/html/licenses/THIRD_PARTY_NOTICES.md
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1