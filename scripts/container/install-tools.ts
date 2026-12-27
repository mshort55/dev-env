// Runs during the image build, after the Dockerfile installs Node.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function run(program: string, ...args: string[]) {
  execFileSync(program, args, { stdio: 'inherit' });
}
function version(name: string) {
  const value = process.env[name + '_VERSION'];
  if (!value) throw new Error(`Missing build argument ${name}_VERSION`);
  return value;
}
function download(url: string, path: string) {
  run(
    'curl',
    '--fail',
    '--silent',
    '--show-error',
    '--location',
    '--retry',
    '3',
    '--output',
    path,
    url,
  );
}
function archive(url: string, directory: string, ...args: string[]) {
  download(url, 'archive.tar.gz');
  run('tar', '-xzf', 'archive.tar.gz', '--no-same-owner', '-C', directory, ...args);
}
function binary(url: string, path: string) {
  download(url, path);
  chmodSync(path, 0o755);
}
// Upstream release assets use several names for the same CPU.
export function linuxArtifacts(arch: string) {
  if (arch === 'arm64') {
    return { deb: 'arm64', machine: 'aarch64', grpcurl: 'arm64', openshift: 'linux-arm64' };
  }
  if (arch === 'x64') {
    return { deb: 'amd64', machine: 'x86_64', grpcurl: 'x86_64', openshift: 'linux' };
  }
  throw new Error(`Unsupported Linux architecture: ${arch}`);
}

function systemTools() {
  const { deb, machine, grpcurl, openshift } = linuxArtifacts(process.arch);
  const bin = '/usr/local/bin';
  const compose = '/usr/local/lib/docker/cli-plugins/docker-compose';
  mkdirSync('/usr/local/lib/docker/cli-plugins', { recursive: true });
  binary(
    `https://github.com/docker/compose/releases/download/v${version('DOCKER_COMPOSE')}/docker-compose-linux-${machine}`,
    compose,
  );
  symlinkSync(compose, join(bin, 'docker-compose'));
  archive(`https://go.dev/dl/go${version('GO')}.linux-${deb}.tar.gz`, '/usr/local');

  download('https://packages.cloud.google.com/apt/doc/apt-key.gpg', 'cloud-key');
  run('gpg', '--dearmor', '-o', '/usr/share/keyrings/cloud.google.gpg', 'cloud-key');
  writeFileSync(
    '/etc/apt/sources.list.d/google-cloud-sdk.list',
    'deb [signed-by=/usr/share/keyrings/cloud.google.gpg] https://packages.cloud.google.com/apt cloud-sdk main\n',
  );
  mkdirSync('/etc/apt/keyrings', { recursive: true });
  const githubKey = '/etc/apt/keyrings/githubcli-archive-keyring.gpg';
  download('https://cli.github.com/packages/githubcli-archive-keyring.gpg', githubKey);
  chmodSync(githubKey, 0o644);
  writeFileSync(
    '/etc/apt/sources.list.d/github-cli.list',
    `deb [arch=${deb} signed-by=${githubKey}] https://cli.github.com/packages stable main\n`,
  );
  run('apt-get', 'update');
  run('apt-get', 'install', '-y', 'google-cloud-cli', 'gh');
  run('apt-get', 'clean');
  rmSync('/var/lib/apt/lists', { recursive: true, force: true });

  archive(
    `https://mirror.openshift.com/pub/openshift-v4/clients/ocp/${version('OPENSHIFT')}/openshift-client-${openshift}.tar.gz`,
    bin,
    'oc',
    'kubectl',
  );
  archive(
    `https://github.com/mikefarah/yq/releases/download/v${version('YQ')}/yq_linux_${deb}.tar.gz`,
    bin,
    `--transform=s/yq_linux_${deb}/yq/`,
    `./yq_linux_${deb}`,
  );
  binary(
    `https://github.com/jqlang/jq/releases/download/jq-${version('JQ')}/jq-linux-${deb}`,
    join(bin, 'jq'),
  );
  binary(`https://kind.sigs.k8s.io/dl/v${version('KIND')}/kind-linux-${deb}`, join(bin, 'kind'));
  archive(
    `https://github.com/kubernetes-sigs/kustomize/releases/download/kustomize/v${version('KUSTOMIZE')}/kustomize_v${version('KUSTOMIZE')}_linux_${deb}.tar.gz`,
    bin,
    'kustomize',
  );
  archive(
    `https://github.com/fullstorydev/grpcurl/releases/download/v${version('GRPCURL')}/grpcurl_${version('GRPCURL')}_linux_${grpcurl}.tar.gz`,
    bin,
    'grpcurl',
  );
  archive(
    `https://github.com/bufbuild/buf/releases/download/v${version('BUF')}/buf-Linux-${machine}.tar.gz`,
    '/usr/local',
    '--strip-components=1',
  );
  download(`https://awscli.amazonaws.com/awscli-exe-linux-${machine}.zip`, 'aws.zip');
  run('unzip', '-q', 'aws.zip');
  run('./aws/install');
  archive(
    `https://github.com/atuinsh/atuin/releases/download/v${version('ATUIN')}/atuin-${machine}-unknown-linux-gnu.tar.gz`,
    bin,
    '--strip-components=1',
  );
  archive(
    `https://github.com/zellij-org/zellij/releases/download/v${version('ZELLIJ')}/zellij-no-web-${machine}-unknown-linux-musl.tar.gz`,
    bin,
  );
}
function userTools() {
  download(`https://astral.sh/uv/${version('UV')}/install.sh`, 'install-uv.sh');
  run('sh', 'install-uv.sh');
  download('https://claude.ai/install.sh', 'install-claude.sh');
  run('bash', 'install-claude.sh', 'latest');
  download('https://cursor.com/install', 'install-cursor.sh');
  run('bash', 'install-cursor.sh');
  run('go', 'install', `github.com/onsi/ginkgo/v2/ginkgo@v${version('GINKGO')}`);
  run('go', 'install', `golang.org/x/tools/gopls@v${version('GOPLS')}`);
}

function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || (mode !== 'system' && mode !== 'user')) {
    const usage = 'Usage: install-tools.ts system|user';
    if (process.argv.length === 3 && mode === '--help') {
      console.log(usage);
      return 0;
    }
    console.error(usage);
    return 2;
  }
  const cwd = process.cwd();
  const temp = mkdtempSync('/tmp/dev-env-tools-');
  try {
    process.chdir(temp);
    if (mode === 'system') systemTools();
    else userTools();
    return 0;
  } finally {
    process.chdir(cwd);
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
