#!/bin/bash
# Points the README's Deploy buttons at your GitHub copy. Usage: bash scripts/set-github-name.sh your-github-name [repo-name]
set -e
NAME="${1:?Give your GitHub user name}"; REPO="${2:-insta-deadlines}"
cd "$(dirname "$0")/.."
sed -i.bak "s#YOUR-GITHUB-NAME%2Finsta-deadlines#${NAME}%2F${REPO}#g; s#YOUR-GITHUB-NAME/insta-deadlines#${NAME}/${REPO}#g" README.md && rm README.md.bak
echo "README now deploys from github.com/$NAME/$REPO"
