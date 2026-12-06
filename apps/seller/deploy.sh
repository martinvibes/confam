#!/bin/sh
# Deploys the seller to Railway.
#
# It uploads the last commit and nothing else, so no local file such as .env can go with it, and it
# puts this folder's Railway and Railpack settings at the top of the upload, where the repository
# keeps the site's. Run it from a directory linked to the Railway project:
#
#   railway link            once, choosing the project and the confam-seller service
#   apps/seller/deploy.sh
#
# The service needs SELLER_OPERATOR_PRIVATE_KEY and TEXTILE_API_KEY, and a volume for open tabs.
set -eu

root=$(git rev-parse --show-toplevel)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git -C "$root" archive HEAD | tar -x -C "$work"
cp "$root/apps/seller/railway.json" "$root/apps/seller/railpack.json" "$work/"

cd "$root"
railway up "$work" --path-as-root --service "${RAILWAY_SERVICE:-confam-seller}" --ci
