<?php

namespace App\Console\Commands;

use App\Support\Packages;
use Illuminate\Console\Command;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * InstallPackage
 *
 * Puts a store app's zip on this LiteOS (App\Support\Packages), replacing another version of it, without the store:
 * for a developer trying a package, or an administrator with a zip in hand. Accounts still install it for themselves.
 *   php artisan liteos:install-package path/to/co.liteos.hello-1.0.0.zip
 */
class InstallPackage extends Command
{
    protected $signature = 'liteos:install-package {zip : The package\'s zip file}';

    protected $description = 'Install a store app from its zip file (it runs sandboxed)';

    public function handle(): int
    {
        $zip = (string) $this->argument('zip');
        if (! is_file($zip)) {
            $this->error('There is no file at '.$zip.'.');

            return self::FAILURE;
        }
        try {
            $m = Packages::install($zip);
        } catch (HttpException $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }
        $perms = (array) ($m['permissions'] ?? []);
        $this->info($m['name'].' '.$m['version'].' ('.$m['id'].') is installed.');
        $this->line($perms ? 'It may use: '.implode(', ', $perms).'.' : 'It asks for no permissions.');

        return self::SUCCESS;
    }
}
