pipeline {
    agent { label 'evolv-ci' }
    options {
        disableConcurrentBuilds()
        timeout(time: 30, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
    }
    stages {
        stage('Verify Docker deployment') {
            steps {
                sh 'bash tests/compose-smoke.sh'
            }
        }
    }
}
