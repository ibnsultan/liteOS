<?php

namespace App\Console\Commands;

use App\Support\Packages;
use Illuminate\Console\Command;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * RemovePackage
 *
 * Takes a store app off this LiteOS (App\Support\Packages), with its files. What each user kept with OS.storage stays
 * in their drives, under /.apps/<id>/.
 */
class RemovePackage extends Command
{
    protected $signature = 'liteos:remove-package {id : The app\'s id, such as co.liteos.hello}';

    protected $description = 'Remove an installed store app';

    public function handle(): int
    {
        try {
            Packages::remove((string) $this->argument('id'));
        } catch (HttpException $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }
        $this->info($this->argument('id').' is removed.');

        return self::SUCCESS;
    }
}
