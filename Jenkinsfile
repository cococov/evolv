pipeline {
    agent { label 'evolv-ci' }
    options {
        disableConcurrentBuilds()
        timeout(time: 30, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
    }
    environment {
        XDG_DATA_HOME = "${WORKSPACE}/.cache/ci/data"
        XDG_CACHE_HOME = "${WORKSPACE}/.cache/ci/cache"
        COREPACK_HOME = "${WORKSPACE}/.cache/ci/corepack"
        PNPM_HOME = "${WORKSPACE}/.cache/ci/pnpm"
    }
    stages {
        stage('Install') {
            steps {
                sh 'node --version && pnpm --version && pnpm install --frozen-lockfile'
            }
        }
        stage('Verify') {
            steps {
                sh '''#!/usr/bin/env bash
set -euo pipefail
if command -v pg_config >/dev/null; then export PATH="$(pg_config --bindir):$PATH"; fi
if ! command -v initdb >/dev/null; then
    cache="$WORKSPACE/.local/pg17"
    mkdir -p "$cache"
    archive=$(npm pack @embedded-postgres/linux-x64@17.12.0-beta.19 --pack-destination "$cache" --silent)
    (cd "$cache" && echo "f9d4f8a45653a6cbebc1f988fcb0f07861723ce76908121bb5ad619ec7269ec9  $archive" | sha256sum -c -)
    tar -xzf "$cache/$archive" -C "$cache"
    node "$cache/package/scripts/hydrate-symlinks.js"
    export PATH="$cache/package/native/bin:$PATH"
    export LD_LIBRARY_PATH="$cache/package/native/lib:${LD_LIBRARY_PATH:-}"
fi
pnpm run setup
trap 'pg_ctl -D .local/postgres -m fast -w stop >/dev/null' EXIT
pnpm run verify
'''
            }
        }
    }
}
