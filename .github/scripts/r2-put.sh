# Upload one file to the download storage (Cloudflare R2), trying up to three times.
#
#   . .github/scripts/r2-put.sh
#   put <file> <name in the bucket> [more `aws s3 cp` options]
#
# Needs R2_BUCKET, R2_ENDPOINT and the AWS_* variables. The storage sometimes answers "internal
# server error" for a moment: on 9 December 2026 one such answer, on the last small file, stopped
# the Mac release of 0.2.0 after every installer was already up.
put() {
  local try
  for try in 1 2 3; do
    if aws s3 cp "$1" "s3://$R2_BUCKET/$2" --endpoint-url "$R2_ENDPOINT" "${@:3}"; then return 0; fi
    echo "::warning::Upload of $2 failed (try $try of 3)"
    sleep $((try * 15))
  done
  echo "::error::Could not upload $2 after three tries"
  return 1
}
