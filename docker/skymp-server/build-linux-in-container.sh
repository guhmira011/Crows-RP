#!/bin/bash
set -euo pipefail
cd /src

sed -i 's/\r$//' build.sh bootstrap-vcpkg.sh 2>/dev/null || true
chmod +x build.sh bootstrap-vcpkg.sh 2>/dev/null || true

if [ ! -x vcpkg/vcpkg ]; then
  echo "Bootstrapping vcpkg (Linux)..."
  (cd vcpkg && ./bootstrap-vcpkg.sh -disableMetrics)
fi

echo "CMake configure..."
./build.sh --configure -DCMAKE_BUILD_TYPE=Release

if [ "${CONFIGURE_ONLY:-0}" = "1" ]; then
  echo "ConfigureOnly: done"
  exit 0
fi

JOBS="${JOBS:-$(nproc)}"
echo "Building skymp5-server with -j${JOBS}..."
cmake --build build --config Release --target skymp5-server -j"${JOBS}"
ls -lh build/dist/server/scam_native.node
