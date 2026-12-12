{
  inputs.nixpkgs.url = "https://channels.nixos.org/nixos-26.11/nixexprs.tar.zst";
  outputs = { nixpkgs, ... }:
    let
      each = nixpkgs.lib.genAttrs [ "aarch64-linux" "x86_64-linux" ];
    in {
      packages = each (system: {
        default = nixpkgs.legacyPackages.${system}.writeShellApplication {
          name = "piece2pic";
          runtimeInputs = [ nixpkgs.legacyPackages.${system}.python3 ];
          text = ''exec python -m http.server 8080 --bind 127.0.0.1 --directory ${./web}'';
        };
      });
      devShells = each (system: let pkgs = nixpkgs.legacyPackages.${system}; in {
        default = pkgs.mkShellNoCC { packages = with pkgs; [ python3 nodejs mkcert ]; };
      });
    };
}
