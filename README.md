# 3D Animation Studio

Mobile 3D animation app (three.js in a Capacitor Android shell).

## Get the APK
Open the **Actions** tab, pick the latest successful **Build APK** run, and download `3d-animation-studio-apk`.

This is a debug build. The build keeps its signing key in the Actions cache so updates can install over each other, but GitHub drops caches unused for 7 days. If an update refuses to install, uninstalling deletes saved projects.

## Features
Project library with autosave, GLB/GLTF/OBJ and image import, bone posing, keyframes and Bezier graphs, camera animation, screen effects, lighting, backgrounds, text, UNRENDER preview geometry, MP4 export with sound effects, keyframe presets, particles and a first-person camera, ready-made Idle/Walk/Run and auto-keying.

## Not done yet
Import thumbnails, replacing textures, voice recording, FBX, Draco/KTX2-compressed GLB. Not yet tested on a real phone.

## Develop
`npm ci && npm run build && python3 test.py`
