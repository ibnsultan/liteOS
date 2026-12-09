<?php

namespace Tests;

use App\Support\Packages;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Monolog\Handler\NullHandler;

abstract class TestCase extends BaseTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        /**
         * Tests sign in and change accounts all the time; none of that belongs in the real security log
         * (SecurityLogTest points the channel at a file of its own).
         */
        config(['logging.channels.security' => ['driver' => 'monolog', 'handler' => NullHandler::class]]);

        /** Store apps installed on this machine aren't part of any test (PackagesTest sets its own). */
        config(['liteos.packages_path' => sys_get_temp_dir().DIRECTORY_SEPARATOR.'los-no-packages']);
        Packages::forget();
    }
}
