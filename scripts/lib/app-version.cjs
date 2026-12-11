// The app version shown in the UI: vX.Y.Z
//
// X.Y comes from the latest Git tag (v5.0, v6.0, ...) and is raised by hand when a
// feature milestone is reached. Z is the number of commits since that tag, so every
// deploy gets a new patch without anybody editing a file.
//
//   git tag -a v7.0 -m "次の大きな機能"
//
// APP_VERSION overrides the detected value (needed when building without .git, e.g. Docker).
const { execFileSync } = require('node:child_process');

// "v6.0-180-gaeeda78" -> "6.0.180"; "v6.0-0-gabc1234" -> "6.0.0"
function parseGitDescribe(description) {
  const match = /^v(\d+\.\d+)(?:\.\d+)?-(\d+)-g[0-9a-f]+$/i.exec(String(description).trim());
  return match ? `${match[1]}.${match[2]}` : null;
}

function detectAppVersion({ dir = process.cwd(), env = process.env, run = execFileSync } = {}) {
  const explicit = String(env.APP_VERSION || '').trim().replace(/^v/i, '');
  if (explicit) return explicit;
  try {
    const described = run('git', ['describe', '--tags', '--long', '--match', 'v[0-9]*'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return parseGitDescribe(described);
  } catch {
    return null; // no Git or no version tag: show nothing rather than a made-up number
  }
}

module.exports = { parseGitDescribe, detectAppVersion };
