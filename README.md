# 3D Animation Studio

Mobile 3D animation app (three.js in a Capacitor Android shell).

## Get the APK
Open the **Actions** tab, pick the latest successful **Build APK** run, and download `3d-animation-studio-apk`.

This is a debug build. Each run is signed with a new key, so updating over an older install fails, and uninstalling deletes saved projects. Add a permanent signing key before relying on it.

## Status
- [x] Stage 1: home screen, icon, project saving, model import and transforms
- [ ] Stage 2: bone posing, keyframes, timeline, graph editor, undo/redo
- [ ] Stage 3: camera, images, lighting, effects
- [ ] Stage 4: UNRENDER, MP4 export

## Develop
`npm ci && npm run build && python3 test.py`
