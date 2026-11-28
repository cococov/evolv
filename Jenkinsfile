pipeline {
    agent { label 'evolv-ci' }
    options {
        disableConcurrentBuilds()
        timeout(time: 30, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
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
pnpm run setup
trap 'pg_ctl -D .local/postgres -m fast -w stop >/dev/null' EXIT
pnpm run verify
'''
            }
        }
    }
}
