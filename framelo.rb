cask "framelo" do
  arch arm: "arm64", intel: "x64"

  version "0.1.0"
  # Replace with real checksums once v0.1.0 release DMGs are published
  # (the Update Homebrew Tap workflow computes them automatically).
  sha256 :no_check

  url "https://github.com/clever-mechanisms/framelo/releases/download/v#{version}/Framelo-#{arch}.dmg"
  name "Framelo"
  desc "Creator-focused screen recorder with auto-zoom, cursor effects, and more"
  homepage "https://getframelo.app"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "Framelo.app"

  zap trash: [
    "~/Library/Application Support/Framelo",
    "~/Library/Preferences/dev.clevermechanisms.Framelo.plist",
    "~/Library/Saved Application State/dev.clevermechanisms.Framelo.savedState",
  ]
end
