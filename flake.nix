# SHADE natively on NixOS (decision 0005 points 3 to 10), experimental in 0.1; the image stays the reference way to run
# it. One release of this repository gives:
#   packages.<system>.shade   the built API, admin screens and console commands (nix/package.nix)
#   nixosModules.shade        services.shade.instances.<name> (nix/module.nix)
#   checks.<system>.nixos     the VM test: one instance with its three roles (nix/test.nix)
#   checks.<system>.module    the module's own refusals, evaluated without a VM (nix/module-check.nix)
# The docs' page "NixOS" shows how to use them.
{
  description = "SHADE natively on NixOS (experimental)";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forSystems (pkgs: rec {
        shade = pkgs.callPackage ./nix/package.nix { };
        default = shade;
      });

      nixosModules = {
        shade = import ./nix/module.nix self;
        default = self.nixosModules.shade;
      };

      checks = forSystems (pkgs: {
        nixos = pkgs.testers.runNixOSTest (import ./nix/test.nix self);
        module = import ./nix/module-check.nix { inherit pkgs self; };
      });
    };
}
