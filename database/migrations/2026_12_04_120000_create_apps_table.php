<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * apps: the store apps on this LiteOS (App\Support\Packages): approved from the store by an administrator, or put on
 * with php artisan liteos:install-package (approved_by empty). One row per app, with the manifest of the version in
 * use; its files are in storage/app/apps/<id>/<version>/, and the previous version is kept there for a roll back.
 */
return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('apps', function (Blueprint $table) {
            $table->string('id', 120)->primary();
            $table->string('name', 120);
            $table->string('version', 40);
            $table->json('manifest');
            $table->foreignId('approved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('approved_at')->nullable();
            $table->string('previous_version', 40)->nullable();
            $table->timestamps();
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('apps');
    }
};
