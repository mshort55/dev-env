# User bin paths
export PATH="$HOME/.local/bin:$HOME/go/bin:$PATH"
if [[ -n ${WORKSPACE_DIR_NAME:-} ]]; then
  export PATH="/$WORKSPACE_DIR_NAME/npm-clis/node_modules/.bin:$PATH"
fi

# Shell completions
source <(kubectl completion bash)
source <(oc completion bash)
eval "$(gh completion -s bash)"
[[ -f /usr/share/google-cloud-sdk/completion.bash.inc ]] && source /usr/share/google-cloud-sdk/completion.bash.inc

# Atuin shell history
[[ -f ~/.bash-preexec.sh ]] && source ~/.bash-preexec.sh
eval "$(atuin init bash)"

if [[ -t 0 ]]; then export GPG_TTY="$(tty)"; fi
if [[ ${DEV_ENV_HEADLESS:-} != 1 ]]; then
  source <(node "$DEV_ENV_DIR/scripts/container/keyring.ts")
fi
