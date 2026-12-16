#!/usr/bin/env bash
# one-loop git helper. Runs one git operation on a checkout volume, in a one-shot container.
# The credential ("<git username> <token>") arrives in this one-shot container's own env and is
# unset at once; it never reaches args, a file, a volume or the log.
# The checkout's own .git/config and hooks are never trusted: each repo's config is replaced
# with a clean one before git runs, and hooks, fsmonitor and ssh commands are disabled.
set -euo pipefail

op="${1:?usage: git-helper <clone|checkout|push|head|inspect>}"
spec="${GIT_HELPER_SPEC:?}"
root=/workspace

# A local repo the launcher mounted read-only at its own path (ADR 0032): is it a repo, and which
# branch is its default? Prints "OK <branch>" or "PROBLEM <why>" last; needs no credential.
if [ "$op" = inspect ]; then
  path=$(jq -r '.path' <<<"$spec")
  export HOME=/tmp/git-helper-home GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
  mkdir -p "$HOME"
  gi() { git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c safe.directory="$path" -C "$path" "$@"; }
  if [ ! -d "$path" ]; then echo "PROBLEM $path doesn't exist on the host."; exit 1; fi
  if ! gi rev-parse --git-dir >/dev/null 2>&1; then echo "PROBLEM $path is not a git repository."; exit 1; fi
  for b in "$(gi symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|^origin/||')" main master "$(gi symbolic-ref --quiet --short HEAD 2>/dev/null)"; do
    if [ -n "$b" ] && gi show-ref --verify --quiet "refs/heads/$b"; then echo "OK $b"; exit 0; fi
  done
  echo "PROBLEM $path has no branches yet; commit something first."
  exit 1
fi

read -r git_user git_token <<<"${GIT_HELPER_CREDENTIAL:-}" || true
unset GIT_HELPER_CREDENTIAL
if [ -z "${git_token:-}" ]; then echo "git-helper: no credential" >&2; exit 3; fi
auth="$(printf '%s:%s' "$git_user" "$git_token" | base64 | tr -d '\n')"
unset git_token

export HOME=/tmp/git-helper-home
mkdir -p "$HOME"
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false
# Passed through git's environment config, so it never appears in a process list or a log.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraHeader GIT_CONFIG_VALUE_0="Authorization: Basic ${auth}"

SAFE=(-c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.sshCommand=/bin/false -c credential.helper=
      -c protocol.allow=never -c protocol.https.allow=always -c protocol.http.allow=always -c protocol.file.allow=never
      -c core.askPass=/bin/false -c submodule.recurse=false -c advice.detachedHead=false)

g() { git "${SAFE[@]}" "${LOCAL[@]}" "$@"; }
LOCAL=()

clean_config() {
  local dir="$1" url="$2"
  cat > "$dir/.git/config" <<CFG
[core]
	repositoryformatversion = 0
	filemode = true
	bare = false
	logallrefupdates = true
[remote "origin"]
	url = $url
	fetch = +refs/heads/*:refs/remotes/origin/*
CFG
  rm -f "$dir/.git/config.worktree" "$dir/.git/hooks/"* 2>/dev/null || true
}

count=$(jq '.repos | length' <<<"$spec")
for ((i = 0; i < count; i++)); do
  r() { jq -r ".repos[$i].$1 // empty" <<<"$spec"; }
  url=$(r url); dir="$root/$(r dir)"; branch=$(r branch); base=$(r base)
  # Only a repo the launcher mounted may be reached over file://, and git may trust its owner (ADR 0032).
  if [[ "$url" == file://* ]]; then LOCAL=(-c protocol.file.allow=always -c "safe.directory=${url#file://}"); else LOCAL=(); fi
  case "$op" in
    clone)
      rm -rf "$dir"
      g clone --no-recurse-submodules ${base:+--branch "$base"} "$url" "$dir"
      clean_config "$dir" "$url"
      ;;
    checkout)
      clean_config "$dir" "$url"
      g -C "$dir" fetch --no-recurse-submodules origin "+refs/heads/$base:refs/remotes/origin/$base"
      if g -C "$dir" ls-remote --exit-code --heads origin "$branch" >/dev/null 2>&1; then
        g -C "$dir" fetch --no-recurse-submodules origin "+refs/heads/$branch:refs/remotes/origin/$branch"
        g -C "$dir" checkout -B "$branch" "origin/$branch"
      else
        g -C "$dir" checkout -B "$branch" "origin/$base"
      fi
      ;;
    push)
      clean_config "$dir" "$url"
      author_name=$(jq -r '.identity.authorName' <<<"$spec"); author_email=$(jq -r '.identity.authorEmail' <<<"$spec")
      message=$(r message); message="${message:-Changes from one-loop}"
      g -C "$dir" add -A
      if ! g -C "$dir" diff --cached --quiet; then
        GIT_AUTHOR_NAME="$author_name" GIT_AUTHOR_EMAIL="$author_email" \
        GIT_COMMITTER_NAME="$(jq -r '.identity.committerName' <<<"$spec")" GIT_COMMITTER_EMAIL="$(jq -r '.identity.committerEmail' <<<"$spec")" \
          g -C "$dir" commit --no-verify -q -m "$message"
      fi
      g -C "$dir" push --no-verify origin "HEAD:refs/heads/$branch"
      echo "pushed $(g -C "$dir" rev-parse HEAD) to $branch"
      ;;
    head)
      echo "$(r dir) $(g -C "$dir" rev-parse HEAD)"
      ;;
    *) echo "unknown op $op" >&2; exit 2 ;;
  esac
done
