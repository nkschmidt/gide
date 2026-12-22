{ pkgs ? import <nixpkgs> { } }:
let
  pname = "governed-ide";
  version = "0.1.0";
  src = ./Governed-IDE-x86_64.AppImage;
  contents = pkgs.appimageTools.extract { inherit pname version src; };
  # The FHS host is only a desktop implementation. Headless never enters it.
  desktop = pkgs.appimageTools.wrapType2 {
    inherit pname version src;
    extraPkgs = p: [ p.libsecret p.xorg.libxkbfile p.ollama-cpu p.which p.git p.bash p.ripgrep p.procps ];
    profile = ''
      if [ -z "''${FONTCONFIG_FILE:-}" ] && [ ! -f /etc/fonts/fonts.conf ]; then
        export FONTCONFIG_FILE=${pkgs.makeFontsConf { fontDirectories = [ pkgs.dejavu_fonts ]; }}
      fi
    '';
    extraInstallCommands = ''
      install -Dm644 ${contents}/governed-ide.desktop $out/share/applications/governed-ide.desktop
      substituteInPlace $out/share/applications/governed-ide.desktop --replace-fail 'Exec=AppRun' 'Exec=governed-ide'
      install -Dm644 ${contents}/governed-ide.png $out/share/icons/hicolor/512x512/apps/governed-ide.png
    '';
  };
  # Patch bundled ELF helpers (rg, pty and native addons) for Nix's loader too.
  headless = pkgs.stdenv.mkDerivation {
    name = "${pname}-headless-runtime-${version}";
    nativeBuildInputs = [ pkgs.autoPatchelfHook ];
    buildInputs = [ pkgs.libsecret pkgs.stdenv.cc.cc.lib ];
    dontUnpack = true;
    installPhase = ''
      mkdir -p $out
      cp -r ${contents}/resources/headless/. $out/
    '';
  };
  manifest = builtins.toJSON {
    version = 1;
    profiles = {
      desktop.entry = "${desktop}/bin/governed-ide";
      headless.entry = "${headless}/lib/backend/main.js";
    };
  };
in pkgs.runCommand "${pname}-${version}" {
  nativeBuildInputs = [ pkgs.makeWrapper ];
  meta = {
    description = "Governed development workspace with desktop and headless profiles";
    mainProgram = "governed-ide";
    platforms = [ "x86_64-linux" ];
  };
} ''
  mkdir -p $out/bin $out/libexec
  printf '%s' '${manifest}' > $out/libexec/runtime.json
  # Reuse the same launcher and kernel; Nix supplies Node's loader and shared libraries.
  makeWrapper ${pkgs.nodejs_24}/bin/node $out/bin/governed-ide \
    --add-flags "${contents}/resources/launcher/runtime.cjs $out/libexec/runtime.json" \
    --prefix LD_LIBRARY_PATH : ${pkgs.lib.makeLibraryPath [ pkgs.libsecret pkgs.stdenv.cc.cc.lib ]} \
    --prefix PATH : ${pkgs.lib.makeBinPath [ pkgs.nodejs_24 pkgs.which pkgs.git pkgs.bash pkgs.ripgrep pkgs.ollama-cpu pkgs.procps ]}
  cp -r ${desktop}/share $out/share
''
