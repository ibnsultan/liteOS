<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * app_installs: which accounts installed which store app (App\Support\Packages). The app's files are shared: installing
 * only adds it to the account's launcher and file associations. Removing the app or the account removes its rows.
 */
return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('app_installs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('app_id', 120);
            $table->foreign('app_id')->references('id')->on('apps')->cascadeOnDelete();
            $table->timestamp('installed_at');
            $table->unique(['user_id', 'app_id']);
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('app_installs');
    }
};
