#!/usr/bin/env bash
# Installs the package with one app left out, then with everything. For a throwaway Mac.
set -euo pipefail
package=$1

choices=$RUNNER_TEMP/choices.plist
cat > "$choices" <<END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><array><dict>
  <key>choiceIdentifier</key><string>willacut</string>
  <key>choiceAttribute</key><string>selected</string>
  <key>attributeSetting</key><integer>0</integer>
</dict></array></plist>
END

# The apps are for Apple silicon and the test machine is an Intel Mac, so the test uses a
# copy of the package that skips that one check.
work=$(mktemp -d)
pkgutil --expand "$package" "$work/suite"
grep -q 'hostArchitectures="arm64"' "$work/suite/Distribution"
if [ "$(uname -m)" != arm64 ]; then
  sed -i '' 's/hostArchitectures="arm64"/hostArchitectures="arm64,x86_64"/' "$work/suite/Distribution"
  package=$work/test.pkg
  pkgutil --flatten "$work/suite" "$package"
fi

installer -showChoicesXML -pkg "$package" -target / | grep -A1 choiceDescription\<
sudo installer -pkg "$package" -target / -applyChoiceChangesXML "$choices"
test -d /Applications/WillaSuite.app
test -d /Applications/WillaShop.app
test ! -e /Applications/WillaCut.app
sudo installer -pkg "$package" -target /
for app in Suite Shop Draw Effects Cut Sound Pages; do
  codesign --verify --deep --strict "/Applications/Willa$app.app"
done
