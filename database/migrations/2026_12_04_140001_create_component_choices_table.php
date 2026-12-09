<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * component_choices: the build each account chose for a name ("runtime.python" -> Python full), when it isn't the
 * default (App\Support\Components). Removing the build or the account removes the choice, and the account is back on
 * the default.
 */
return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('component_choices', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('provides', 120);
            $table->string('component_id', 120);
            $table->foreign('component_id')->references('id')->on('components')->cascadeOnDelete();
            $table->timestamp('chosen_at');
            $table->unique(['user_id', 'provides']);
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('component_choices');
    }
};
